// Only simulations ship with this service. A production provider must implement the
// same contract against the company's approved read, write and receipt services.
export function createMockProvider({ submitResult, supplementResult, loseResponse = false } = {}) {
  const calls = { submit: [], supplement: [], lookup: [] };
  const suffix = (p) => p.request_id.replaceAll('-', '').slice(0, 12).toUpperCase();
  function record(kind, p) {
    calls[kind].push(p.request_id);
    if (calls[kind].length > 100) calls[kind].shift();
  }
  function accepted(p) {
    return { status: 'submitted', application_no: p.original?.reference || 'EGBKDEMO' + suffix(p) };
  }
  return {
    simulated: true,
    calls,
    async search(q) {
      return {
        sailings: [
          {
            ...q,
            id: 'demo-' + [q.origin, q.destination, q.startDate, q.mode].join('-'),
            vessel: 'DEMO VESSEL',
            voyage: '001N',
            etd: q.startDate,
            bookable: true,
            status: 'Space',
            bookingEnabled: true,
            viaCodes: q.transitPort ? [q.transitPort] : [],
          },
        ],
      };
    },
    async submit(p) {
      record('submit', p);
      if (loseResponse) throw new Error('Simulated loss of receipt');
      return submitResult || accepted(p);
    },
    async supplement(p) {
      record('supplement', p);
      return supplementResult || accepted(p);
    },
    async lookup(p) {
      record('lookup', p);
      if (p.status !== 'submitted') return submitResult || accepted(p);
      return {
        status: 'booking_number_issued',
        application_no: p.application_no,
        booking_no: 'BKSITDEMO' + suffix(p),
      };
    },
  };
}
