(() => {
    const fields = document.querySelectorAll("[data-max-characters]");

    fields.forEach((field, index) => {
        const maxCharacters = Number(field.dataset.maxCharacters);
        const counter = document.createElement("small");
        counter.id = `text-limit-counter-${index + 1}`;
        counter.className = "text-limit-counter";
        counter.setAttribute("aria-live", "polite");
        counter.style.display = "block";
        counter.style.minHeight = "1.2em";
        counter.style.width = "fit-content";
        counter.style.margin = "3px 0 0 auto";
        counter.style.padding = "2px 6px";
        counter.style.borderRadius = "4px";
        counter.style.fontSize = "0.85em";
        counter.style.fontWeight = "600";
        counter.style.color = "#f2c14e";
        counter.style.backgroundColor = "#2a2a31";
        counter.style.textAlign = "right";
        counter.style.pointerEvents = "none";
        counter.style.userSelect = "none";

        field.insertAdjacentElement("afterend", counter);
        const describedBy = (field.getAttribute("aria-describedby") || "")
            .split(/\s+/)
            .filter(Boolean);
        describedBy.push(counter.id);
        field.setAttribute("aria-describedby", describedBy.join(" "));

        const updateCharacterCount = () => {
            const characterCount = Array.from(field.value).length;
            const overLimit = characterCount > maxCharacters;

            counter.textContent = `${characterCount}/${maxCharacters} znaków`;
            counter.style.color = overLimit ? "#ff6b6b" : "#f2c14e";
            counter.style.backgroundColor = overLimit ? "#4a2020" : "#2a2a31";
            field.setCustomValidity(overLimit ? `Maksymalnie ${maxCharacters} znaków.` : "");
            field.setAttribute("aria-invalid", overLimit ? "true" : "false");
        };

        field.addEventListener("input", updateCharacterCount);
        updateCharacterCount();
    });
})();
