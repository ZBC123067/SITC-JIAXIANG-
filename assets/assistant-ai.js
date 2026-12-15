(() => {
  "use strict";
  function mount({ request, perform, source, accept, label }) {
    const { node, button, t } = globalThis.SitcReviewFields;
    const area = document.getElementById("officialTaskAI");
    const summary = node("summary");
    const body = node("fieldset", "assistant-backup");
    const description = node("p", "official-field-help");
    const content = node("div", "assistant-ai-content");
    const status = node("p", "official-field-error");
    const preview = button("", show);
    status.setAttribute("role", "status");
    preview.id = "officialAiPreview";
    body.append(description, preview, content, status);
    area.append(summary, body);
    let service, original;
    function report(message = "", invalid = false) {
      status.hidden = !message;
      status.classList.toggle("is-status", !invalid);
      status.textContent = message;
    }
    function reset() {
      content.replaceChildren();
      original = undefined;
      report();
    }
    function current() {
      const data = source();
      if (data && JSON.stringify(data) === original) return true;
      reset();
      report(t("资料已变化，请重新预览。", "Details changed. Preview the text again."), true);
      return false;
    }
    function show() {
      reset();
      const input = source();
      if (!input) return report(t("请先识别一票资料或载入一票任务。", "Read or load one booking first."), true);
      original = JSON.stringify(input);
      perform(async () => {
        const result = await request("ai", { action: "preview", ...input });
        return () => {
          if (!current()) return;
          const field = node("textarea");
          field.id = "officialAiText";
          field.readOnly = true;
          field.rows = 7;
          field.value = result.text;
          const title = node("label", "", t("待发送文字", "Text to send"));
          title.htmlFor = field.id;
          const send = button(t("确认发送并识别", "Send text for extraction"), () => {
            if (!current() || !confirm(t("确认仅向 " + result.origin + " 发送以上本票文字？请先核对公司允许的资料范围。",
              "Send the text shown above to " + result.origin + "? Confirm that your company permits this disclosure."))) return;
            perform(async () => {
              const response = await request("ai", { action: "extract", materialId: input.materialId, id: result.id, confirmed: true });
              return () => { if (current()) suggestions(response, input.materialId); };
            }, report);
          });
          send.id = "officialAiExtract";
          content.replaceChildren(title, field, send);
        };
      }, report);
    }
    function suggestions(response, materialId) {
      content.replaceChildren();
      for (const item of response.suggestions || []) {
        const row = node("div", "assistant-ai-change");
        const title = label(item.path) || item.path;
        row.append(node("strong", "", title + " · " + item.value));
        if (item.conflict) row.append(node("span", "", t("与原值不符，保留 ", "Different value. Keeping ") + item.previous));
        row.append(node("small", "", t("原文 ", "Source ") + item.evidence));
        content.append(row);
      }
      if (response.warnings?.length) content.append(node("p", "official-field-help", response.warnings.join(" ")));
      if (!response.id) return report(t("没有可以补入的建议，已保留本地结果。", "No supported additions. Local results kept."));
      const apply = button(t("补入有原文依据的空缺项", "Apply supported additions"), () => {
        if (!current()) return;
        perform(async () => {
          const result = await request("ai", { action: "apply", materialId, id: response.id, confirmed: true });
          return () => {
            reset();
            accept(result);
            report(t("已补入本票，请在选定航次后逐项核对。", "Details added. Review the fields after choosing a sailing."));
          };
        }, report);
      });
      apply.id = "officialAiApply";
      content.append(apply);
    }
    function render(info = service) {
      service = info;
      area.hidden = !info;
      if (!info) return reset();
      summary.textContent = t("AI 辅助识别", "AI-assisted extraction");
      description.textContent = t("仅在确认后，才向指定服务发送预览文字。原始文件和 MSDS 留在本机。",
        "Only the previewed text is sent after confirmation. Original files and MSDS stay local.") + " " + info.origin + " · " + info.model;
      preview.textContent = t("预览本票文字", "Preview this booking");
    }
    return { reset, render, controls(busy) { body.disabled = busy; } };
  }
  globalThis.SitcAssistantAI = { mount };
})();
