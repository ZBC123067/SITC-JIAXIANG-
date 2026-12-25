// Opt-in prefill for an unfinished registration. A draft never starts or authorizes a login.
(function (root) {
  "use strict";

  const database = "sitc-ebooking-registration";
  const encoder = new TextEncoder();
  const binding = encoder.encode(database + "/v1");
  const algorithm = iv => ({ name: "AES-GCM", iv, additionalData: binding });
  let pending = Promise.resolve();

  // Keep save/read/forget in invocation order, including while the first save is generating a key.
  function ordered(action) {
    const result = pending.then(() => root.navigator.locks
      ? root.navigator.locks.request(database, action) : action());
    pending = result.catch(() => {});
    return result;
  }

  // A draft holds only the sign-in. The booking region is chosen after registration, so one kept by an older draft is dropped.
  function validate({ loginId, password }) {
    if (typeof loginId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._@-]{1,63}$/.test(loginId) ||
        typeof password !== "string" || !password || password.length > 128 || /[\x00-\x1f\x7f]/.test(password)) {
      throw new Error("Invalid registration details");
    }
    return { loginId: loginId.toUpperCase(), password };
  }

  // Both records change atomically. The AES key is a structured-cloned, non-exportable CryptoKey.
  function transaction(mode, work) {
    return new Promise((resolve, reject) => {
      const request = root.indexedDB.open(database, 1);
      request.onupgradeneeded = () => request.result.createObjectStore("registration");
      request.onerror = () => reject(request.error);
      let blocked = false;
      request.onblocked = () => { blocked = true; reject(new Error("Registration storage blocked")); };
      request.onsuccess = () => {
        const db = request.result;
        let tx;
        try {
          if (blocked) return;
          tx = db.transaction("registration", mode);
          const requests = work(tx.objectStore("registration"));
          tx.oncomplete = () => resolve(requests?.map(item => item.result));
          tx.onabort = () => reject(tx.error || new Error("Registration storage unavailable"));
        } catch (error) {
          tx?.abort();
          reject(error);
        } finally {
          db.close();
        }
      };
    });
  }

  async function forget() {
    await transaction("readwrite", store => { store.clear(); });
    return true;
  }

  async function save(input) {
    const details = validate(input);
    return ordered(async () => {
      const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const data = await crypto.subtle.encrypt(algorithm(iv), key, encoder.encode(JSON.stringify(details)));
      await transaction("readwrite", store => {
        store.put(key, "key");
        store.put({ iv, data }, "draft");
      });
      return true;
    });
  }

  function read() {
    return ordered(async () => {
      const [key, draft] = await transaction("readonly", store => [store.get("key"), store.get("draft")]);
      if (!key && !draft) return null;
      try {
        if (!key || key.extractable || draft?.iv?.length !== 12) throw new Error("Invalid registration draft");
        const bytes = await crypto.subtle.decrypt(algorithm(draft.iv), key, draft.data);
        return validate(JSON.parse(new TextDecoder().decode(bytes)));
      } catch {
        await forget();
        return null;
      }
    }).catch(() => null);
  }

  root.SitcRegistration = Object.freeze({ save, read, clear: () => ordered(forget).catch(() => false) });
})(globalThis);
