// Builds one checkbox per option. Checked means the switch is on.
// OPTIONS comes from ../options.js.

const defaults = Object.fromEntries(OPTIONS.map((o) => [o.key, o.on]));
const list = document.getElementById("list");

chrome.storage.sync.get(defaults, (saved) => {
  const settings = { ...defaults, ...saved };
  for (const o of OPTIONS) {
    const li = document.createElement("li");
    const label = document.createElement("label");
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = !!settings[o.key];
    box.addEventListener("change", () => {
      chrome.storage.sync.set({ [o.key]: box.checked });
    });
    label.append(box, document.createTextNode(o.label));
    li.append(label);
    list.append(li);
  }
});
