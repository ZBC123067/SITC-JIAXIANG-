(() => {
  "use strict";
  const { node, t, button } = globalThis.SitcReviewFields;
  const mb = 1024 * 1024;
  function download(file) {
    const bytes = Uint8Array.from(atob(file.base64), ch => ch.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: file.mimeType }));
    const link = node("a");
    link.download = file.name;
    link.href = url;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  function mount(host, run) {
    let data = {}, active = false, saveFirst;
    function update(enabled, edited) {
      host.hidden = !(enabled || data.file);
      host.disabled = edited;
      if (saveFirst) saveFirst.hidden = !edited;
    }

    function render(state = data, dangerous = active) {
      data = state || {};
      active = Boolean(dangerous);
      const { file, uploaded, pending, unNos = [], time } = data;
      host.replaceChildren();
      const heading = node("h4", "", t("MSDS 原件", "Original MSDS"));
      if (active) heading.append(node("span", "official-required", " *"));
      host.append(heading);
      saveFirst = node("p", "official-field-help", t("请先保存明细修改，再核对附件。", "Save the declaration before reviewing the attachment."));
      host.append(saveFirst);
      update(active, false);
      if (!active && !file) return;
      const error = node("p", "official-field-error");
      error.id = "officialAssistantAttachmentError";
      error.setAttribute("role", "alert");
      error.hidden = true;
      const list = node("ul", "official-customer-files");
      const row = node("li");
      const progress = node("progress");
      const label = node("span");
      row.append(label, progress);
      list.append(row);
      function describe(name, size, complete) {
        label.textContent = name + " · " + (size / mb).toFixed(2) + " MB";
        progress.max = size;
        progress.value = complete ? size : 0;
        progress.setAttribute("aria-label", name);
        list.hidden = false;
      }
      if (!file) {
        const drop = node("label", "official-customer-drop");
        const input = node("input");
        input.type = "file";
        input.id = "officialAssistantAttachmentFiles";
        input.accept = ".pdf,.doc,.docx,.jpg,.jpeg,.png";
        input.setAttribute("aria-describedby", "officialAssistantAttachmentHelp " + error.id);
        input.setAttribute("aria-required", "true");
        const hint = node("small", "", t("PDF、DOC、DOCX、JPG、PNG，原件最多 25 MB，上传至 SITC 最多 10 MB。",
          "PDF, DOC, DOCX, JPG or PNG. Up to 25 MB locally and 10 MB for SITC."));
        hint.id = "officialAssistantAttachmentHelp";
        drop.htmlFor = input.id;
        drop.append(node("span", "", t("拖入或选择一份覆盖全部 UN 的原件", "Drop or choose one original covering every UN number")), hint, input);
        list.hidden = true;
        const remove = button(t("移除", "Remove"), () => { list.hidden = true; error.hidden = true; });
        row.append(remove);
        const choose = files => {
          if (input.matches(":disabled") || !files.length) return;
          const item = files[0];
          if (files.length !== 1 || !item.size || item.size > 25 * mb || !/\.(?:pdf|docx?|jpe?g|png)$/i.test(item.name)) {
            error.hidden = false;
            error.textContent = t("请选择一份符合格式、大小限制的 MSDS。", "Choose one MSDS of a supported type and size.");
            input.setAttribute("aria-invalid", "true");
            return;
          }
          input.removeAttribute("aria-invalid");
          error.hidden = true;
          describe(item.name, item.size, false);
          run(() => new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onprogress = event => { progress.value = event.loaded; };
            reader.onload = () => {
              progress.value = item.size;
              resolve({ action: "add", file: { name: item.name, base64: String(reader.result).split(",")[1] } });
            };
            reader.onerror = () => reject(new Error(t("无法读取原件。", "Cannot read the original.")));
            reader.readAsDataURL(item);
          }));
        };
        input.onchange = () => { choose(input.files); input.value = ""; };
        drop.ondragover = event => { event.preventDefault(); if (!input.matches(":disabled")) drop.classList.add("is-over"); };
        drop.ondragleave = () => drop.classList.remove("is-over");
        drop.ondrop = event => { event.preventDefault(); drop.classList.remove("is-over"); choose(event.dataTransfer.files); };
        host.append(drop, list, error);
        return;
      }
      const attachmentId = file.id;
      describe(file.name, file.size, true);
      host.append(list);
      if (!uploaded && !pending) row.append(button(t("移除", "Remove"), () => run({ action: "remove", attachmentId })));
      const getFile = button(t("下载核对原件", "Download original"), () => run({ action: "download", attachmentId }, download));
      getFile.className = "assistant-inline";
      host.append(getFile);
      const note = text => host.append(node("p", "official-field-help", text));
      if (uploaded) return note([t("SITC 已回读上传记录", "Upload verified on SITC"), time, unNos.map(n => "UN " + n).join(", ")].filter(Boolean).join(" · "));
      if (pending) return note(t("请在 SITC 附件窗口核对结果，勿重复上传。", "Check the attachment on SITC. Do not upload again."));
      if (!active) return note(t("危险品分区未启用，本票不会上传此文件。", "Dangerous goods is inactive. This file will stay local."));
      if (!unNos.length) return note(t("请补齐并保存每行四位 UN 号。", "Save a four-digit UN number for every row."));
      if (file.size > 10 * mb) return note(t("文件超过 SITC 上传上限 10 MB，请核对原件。", "The file exceeds SITC’s 10 MB limit."));
      const group = node("fieldset", "assistant-cargo-toggles");
      group.append(node("legend", "", t("已核对原件覆盖的 UN 号", "UN numbers verified against the original")));
      const rowOptions = node("div", "assistant-radios");
      const checks = unNos.map(number => {
        const option = node("label");
        const check = node("input");
        check.type = "checkbox";
        check.value = number;
        option.append(check, node("span", "", "UN " + number));
        rowOptions.append(option);
        return check;
      });
      const send = button(t("上传至 SITC", "Upload to SITC"), () => {
        if (send.disabled || !confirm(t("确认将这份 MSDS 上传到本票 SITC 官网表单？本次不会提交订舱。", "Upload this MSDS to the current SITC form? The booking will remain unsubmitted."))) return;
        run({ action: "upload", attachmentId, confirmed: true, unNos: checks.filter(check => check.checked).map(check => check.value) });
      });
      send.id = "officialAssistantAttachmentUpload";
      send.disabled = true;
      rowOptions.onchange = () => { send.disabled = !checks.every(check => check.checked); };
      group.append(rowOptions);
      host.append(group, send);
    }
    return { render, update, target: () => host.hidden || host.disabled ? null : host.querySelector("input") || host.querySelector("button") };
  }
  globalThis.SitcReviewAttachments = { mount, download };
})();
