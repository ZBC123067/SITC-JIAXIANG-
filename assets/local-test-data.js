// Test data that the admin page publishes on this device. In the same browser it replaces the published
// sailings, rates and agreements, so it runs out by itself and the home page offers to clear it.
(root => {
  const DATASET = "sitc-jiaxiang-test-dataset-v12";
  const AGREEMENTS = "sitc-jiaxiang-test-agreements-v12";
  const DAYS = 7;
  const now = () => new Date().toISOString();
  function read(key) {
    try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
  }
  // Copies from before the expiry was introduced carry no time, so they count as expired.
  const current = time => Date.now() - Date.parse(time) < DAYS * 864e5;

  function dataset() {
    const data = read(DATASET);
    return current(data?.test_published_at) ? data : null;
  }
  function agreements() {
    const list = read(AGREEMENTS);
    return Array.isArray(list) ? list.filter(item => current(item?.published_at)) : [];
  }
  root.SitcTestData = Object.freeze({
    DAYS, dataset, agreements,
    // When the newest copy in use was published, or "" if there is none.
    publishedAt: () => [dataset()?.test_published_at, ...agreements().map(item => item.published_at)].filter(Boolean).sort().at(-1) || "",
    publishDataset: data => localStorage.setItem(DATASET, JSON.stringify({ ...data, test_published_at: now() })),
    publishAgreement(item) {
      // Keep a marker for a disabled agreement, so that it cannot reappear from the local reference table.
      const entry = item.active ? { ...item, rates: item.published_rates } : { id: item.id, code: item.code, active: false };
      localStorage.setItem(AGREEMENTS, JSON.stringify([...agreements().filter(old => old.id !== item.id), { ...entry, published_at: now() }]));
    },
    // The administrator's drafts stay.
    clear() {
      localStorage.removeItem(DATASET);
      localStorage.removeItem(AGREEMENTS);
    }
  });
})(globalThis);
