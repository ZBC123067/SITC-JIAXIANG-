(() => {
  "use strict";
  function mount({ request, perform, onRestore }) {
    const { node, button, t } = globalThis.SitcReviewFields;
    const get = suffix => document.getElementById("officialBackup" + suffix);
    const area = document.getElementById("officialTaskBackup");
    const input = get("Password"), reveal = get("Reveal"), error = get("Error");
    const drop = get("Drop"), picker = get("File"), list = get("List"), restore = get("Restore");
    let target, reading, data, exporting = false;
    function report(text = "", invalid = false) {
      get("Result").hidden = !text || invalid;
      get("Result").textContent = text;
      get("Problem").hidden = !text || !invalid;
      get("Problem").textContent = invalid ? text : "";
    }
    const secretNeeded = () => !data || data.format === "SITC_JIAXIANG_BACKUP";
    function label() {
      get("Label").textContent = t("备份口令", "Backup passphrase");
      input.required = secretNeeded();
      if (input.required) get("Label").append(node("span", "official-required", " *"));
      reveal.setAttribute("aria-label", input.type === "password" ? t("显示口令", "Show passphrase") : t("隐藏口令", "Hide passphrase"));
      reveal.setAttribute("aria-pressed", String(input.type === "text"));
      restore.disabled = !data;
    }
    function strength() {
      const length = input.value.trim().length;
      const score = length < 10 ? 0 : length >= 16 && !/^(.)\1+$/.test(input.value) ? 2 : 1;
      const text = get("Strength");
      text.textContent = length ? [t("弱", "Weak"), t("中等", "Fair"), t("强", "Strong")][score] : t("尚未填写", "Empty");
      text.parentElement.dataset.strength = length ? String(score) : "";
    }
    function validate(mandatory) {
      const invalid = (mandatory || input.value.length) && input.value.trim().length < 10;
      error.textContent = invalid ? t("请使用至少 10 位独立口令。", "Use a separate passphrase of at least 10 characters.") : "";
      error.hidden = !invalid;
      if (invalid) input.setAttribute("aria-invalid", "true");
      else input.removeAttribute("aria-invalid");
      return !invalid;
    }
    function clearSecret() {
      input.value = "";
      input.type = "password";
      strength();
      validate(false);
      label();
    }
    function clearFile() {
      reading?.abort();
      reading = data = undefined;
      picker.value = "";
      list.replaceChildren();
      list.hidden = true;
      report();
      label();
    }
    function choose(files) {
      if (picker.matches(":disabled") || !files.length) return;
      const [file, ...remaining] = files;
      clearFile();
      if (remaining.length || !/\.json$/i.test(file.name) || !file.size || file.size > 170 * 1024 * 1024) {
        return report(t("请选择一份 170 MB 以内的 JSON 备份。", "Select a single JSON backup up to 170 MB."), true);
      }
      const row = node("li");
      const progress = node("progress");
      const reader = reading = new FileReader();
      progress.max = file.size;
      progress.value = 0;
      progress.setAttribute("aria-label", file.name);
      row.append(node("span", "", file.name), progress, button(t("移除", "Remove"), clearFile));
      list.append(row);
      list.hidden = false;
      reader.onprogress = event => { progress.value = event.loaded; };
      reader.onerror = () => report(t("读取备份失败。", "Could not read the backup."), true);
      reader.onload = () => {
        if (reading !== reader) return;
        try {
          progress.value = file.size;
          const content = JSON.parse(String(reader.result).replace(/^\uFEFF/, ""));
          if (!content || !(content.format === "SITC_JIAXIANG_BACKUP" || Array.isArray((content.state || content).tasks))) throw Error();
          data = content;
          reading = undefined;
          label();
          if (!secretNeeded()) {
            validate(false);
            report(t("已选择订舱助手备份。迁移无需口令，原件和回执需重新核对。",
              "Assistant backup selected. No passphrase needed. Recheck files and receipts after migration."));
          }
        } catch { report(t("无法识别备份文件，请选择正确的 JSON。", "Unrecognized JSON backup."), true); }
      };
      reader.readAsText(file);
    }
    function save(materialId) {
      if (!validate(true)) return input.focus();
      perform(async () => {
        exporting = true;
        const { backup, count, records, originals } = await request("backup", { action: "export", materialId, password: input.value });
        return () => {
          const link = node("a");
          const url = URL.createObjectURL(new Blob([JSON.stringify(backup)], { type: "application/json" }));
          link.href = url;
          link.download = "SITC-tasks-" + new Date().toISOString().slice(0,10) + ".json";
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 30000);
          clearSecret();
          report(t("已导出 " + count + " 票任务、" + records + " 条回执记录、" + originals + " 份原件。",
            "Exported " + count + " tasks, " + records + " receipt records and " + originals + " originals."));
        };
      }, report);
    }
    restore.onclick = () => {
      if (!data) return;
      if (secretNeeded() && !validate(true)) return input.focus();
      const login = globalThis.SitcEbooking?.selectedAccount?.()?.sitcLoginId || "";
      if (!confirm(t("确认恢复到当前账号 " + login + "？同号任务跳过，迁移回执保持暂停，已尝试保存的票继续锁定。",
        "Restore to " + login + "? Existing tasks will be skipped. Tracking stays paused and previous save attempts stay locked."))) return;
      perform(async () => {
        const result = await request("backup", { action: "restore", confirmed: true, backup: data,
          ...(secretNeeded() ? { password: input.value } : {}) });
        return () => {
          clearFile();
          clearSecret();
          onRestore(result);
          globalThis.SitcAssistantReceipts.change();
          const { added, records, originals, skipped, otherRegion } = result;
          report(t("恢复 " + added + " 票、" + records + " 条回执记录、" + originals + " 份原件。跳过同号 " + skipped + " 票、其他地区 " + otherRegion + " 票。",
            "Restored " + added + " tasks, " + records + " records and " + originals + " originals. Skipped " + skipped + " duplicates and " + otherRegion + " tasks in other regions."));
        };
      }, report);
    };
    picker.onchange = () => { choose(picker.files); picker.value = ""; };
    drop.ondragover = event => { event.preventDefault(); if (!picker.matches(":disabled")) drop.classList.add("is-over"); };
    drop.ondragleave = () => drop.classList.remove("is-over");
    drop.ondrop = event => { event.preventDefault(); drop.classList.remove("is-over"); choose(event.dataTransfer.files); };
    input.oninput = () => { strength(); if (!error.hidden) validate(true); };
    input.onblur = () => validate(false);
    input.onkeydown = event => { if (event.key === "Enter") event.preventDefault(); };
    reveal.onmousedown = event => event.preventDefault();
    reveal.onclick = () => {
      const { selectionStart, selectionEnd } = input;
      input.type = input.type === "password" ? "text" : "password";
      input.focus();
      input.setSelectionRange(selectionStart, selectionEnd);
      label();
    };
    get("All").onclick = () => save();
    get("One").onclick = () => { if (target) save(target.materialId); };
    area.ontoggle = () => { if (!area.open) clearSecret(); };
    function render(view, selected) {
      area.hidden = !view || !globalThis.SitcEbooking?.selectedAccount?.();
      target = view?.tasks?.find(item => item.materialId === selected);
      get("One").hidden = !target;
      get("Title").textContent = t("任务备份与迁移", "Task backup and migration");
      get("Hint").textContent = t("备份当前账号的分票任务、回执和 MSDS 原件。原件合计最多 64 MB。请单独保存最初导入的客户文件。",
        "Back up saved tasks, receipts and up to 64 MB of MSDS originals for this account. Keep the original customer documents separately.");
      get("Help").textContent = t("本站备份需 10 至 256 位独立口令，仅限同一 SITC 账号和地区恢复。请妥善保管口令。", "Use a separate 10–256 character passphrase. Keep it safe. Restore with the same SITC account and region.");
      get("Choose").textContent = t("拖入或选择备份文件", "Drop or choose a backup");
      get("Formats").textContent = t("JSON，最多 170 MB，支持本站、订舱助手 v2 和 v0.1", "JSON, up to 170 MB. Supports this site and Assistant v2 or v0.1.");
      get("All").textContent = t("导出完整备份", "Export all");
      get("One").textContent = t("导出当前任务", "Export loaded task");
      restore.textContent = t("恢复到当前账号", "Restore to current account");
      strength();
      label();
    }
    return {
      render,
      controls(busy) {
        get("Panel").disabled = busy;
        if (!busy && exporting) { exporting = false; clearSecret(); }
      },
      reset() { area.open = false; clearFile(); clearSecret(); },
    };
  }
  globalThis.SitcAssistantBackup = { mount };
})();
