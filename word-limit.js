(() => {
    const fields = document.querySelectorAll("[data-max-words]");

    fields.forEach((field, index) => {
        const maxWords = Number(field.dataset.maxWords);
        const counter = document.createElement("small");
        counter.id = `word-limit-counter-${index + 1}`;
        counter.className = "word-limit-counter";
        counter.setAttribute("aria-live", "polite");
        counter.style.display = "block";
        counter.style.marginTop = "4px";
        counter.style.fontSize = "0.85em";

        const composer = field.closest(".send, .wysylanie");
        (composer || field).insertAdjacentElement("afterend", counter);
        const describedBy = (field.getAttribute("aria-describedby") || "")
            .split(/\s+/)
            .filter(Boolean);
        describedBy.push(counter.id);
        field.setAttribute("aria-describedby", describedBy.join(" "));

        const updateWordCount = () => {
            const wordCount = field.value.trim().split(/\s+/u).filter(Boolean).length;
            const overLimit = wordCount > maxWords;

            counter.textContent = `${wordCount}/${maxWords} słów`;
            counter.style.color = overLimit ? "#b42318" : "";
            field.setCustomValidity(overLimit ? `Maksymalnie ${maxWords} słów.` : "");
            field.setAttribute("aria-invalid", overLimit ? "true" : "false");
        };

        field.addEventListener("input", updateWordCount);
        updateWordCount();
    });
})();
