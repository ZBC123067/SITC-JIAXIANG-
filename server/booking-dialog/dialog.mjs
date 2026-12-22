import { randomUUID } from 'node:crypto';
import { assess } from './rules.mjs';
import { classify, extract, language } from './extract.mjs';
import { prompt, review, t } from './messages.mjs';

export function turn(state, intent, ask_content, payload) {
  return {
    session_id:state.id, revision:state.revision, intent, stage:state.stage,
    slots:structuredClone(state.slots), missing_required:[...(state.missing || [])],
    need_ask:state.stage==='awaiting_confirmation' || Boolean(state.missing?.length),
    ask_content, ...(payload?{ booking_payload:payload }:{}),
  };
}

export function handoff(state, reason) {
  state.unresolved=state.missing || [];
  state.missing=[];
  state.stage='human';
  state.handoff=reason;
  delete state.delivered;
  return turn(state,'human',t(state.lang,'这票需要人工核对，正在请求人工协助。','I’m requesting assistance from a booking agent.'));
}

function canConfirm(state, message, now) {
  const sent=state.delivered, time=Date.parse(message.sent_at);
  return state.stage==='awaiting_confirmation' && sent?.revision===state.revision &&
    sent.at<time && sent.at>=now-86400000 && time<=now &&
    (!message.reply_to || sent.id===message.reply_to) && !state.missing?.length;
}

export async function advance(state, message, context) {
  const text=message.text.trim();
  const rawIntent=classify(text);
  const lang=language(text,state.lang);
  const start=/订舱|订柜|出货|我要订|发货|\b(?:book|booking|ship|shipment)\b/i.test(text);
  if (!state.id) Object.assign(state,{ id:randomUUID(), revision:0, stage:'idle', slots:{ fields:{}, cargo:{}, containers:[], routing:{} },
    defaults:{}, ambiguous:{}, missing:[] });
  if (state.stage==='human') return turn(state,null,'');
  if (['ready_to_submit','submitting','pending_verification','submitted','failed'].includes(state.stage)) {
    if (['cancel','modify_booking','human'].includes(rawIntent)) return handoff(state,'existing');
    return turn(state,null,'');
  }
  state.lang=lang;
  const confirming = rawIntent==='confirm_booking' && canConfirm(state,message,context.now);
  const prior=state.revision++;
  delete state.delivered;
  if (rawIntent==='human') return handoff(state,'requested');
  if (rawIntent==='cancel') {
    if (state.original) return handoff(state,'existing');
    state.stage='cancelled';
    state.missing=[];
    return turn(state,'cancel',t(lang,'本次订舱对话已取消。','This booking conversation has been cancelled.'));
  }
  state.complaints=rawIntent==='dissatisfied' ? (state.complaints || 0)+1 : 0;
  if (state.complaints>=2) return handoff(state,'dissatisfied');
  const choice=state.asked?.includes('route') && /^[1-5]$/.test(text) ? state.choices?.[+text-1] : null;
  const old=structuredClone(state.slots);
  const { paths,changed }=choice || rawIntent==='confirm_booking' ? { paths:[],changed:[] } : extract(state,text,context.now);
  if (rawIntent==='modify_booking' && !paths.length && !state.rowChoice) return handoff(state,'uncertain');
  if (state.stage==='idle' && !start && !paths.length && !state.uncertain) return turn(state,null,'');
  const modified=changed.some(k=>{
    const value=k.split('.').reduce((obj,key)=>obj?.[key],old);
    return Boolean(value && !state.defaults[k.slice(7)]);
  });
  const intent = rawIntent==='modify_booking' || modified ? 'modify_booking' : confirming ? 'confirm_booking' : 'new_booking';
  if (state.original && (changed.some(k=>!state.original.allowed.includes(k)) || choice)) {
    state.slots=old;
    return handoff(state,'existing');
  }
  const { human, account, missing }=await assess(state,changed,context,choice);
  if (human) return handoff(state,human);
  state.missing=missing;
  if (missing.length) {
    state.stage='collecting';
    return turn(state,intent,prompt(state,changed));
  }
  if (confirming && !changed.length && account && state.slots.route && !state.rowChoice) {
    state.stage='ready_to_submit';
    const payload = {
      request_id:randomUUID(), revision:prior, account:account.account,
      operation:state.original?'supplement':'submit', slots:structuredClone(state.slots),
      ...(state.original ? { original:structuredClone(state.original) } : {}),
    };
    return turn(state,'confirm_booking',t(lang,'已收到确认，正在处理订舱请求。','Confirmation received. Your booking request is being processed.'),payload);
  }
  state.stage='awaiting_confirmation';
  state.asked=[];
  return turn(state,intent,review(state));
}
