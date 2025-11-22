import {
  ExtensionOptions,
  DEFAULT_OPTIONS,
  loadOptions,
  saveOptions
} from "./utils";

const osSelect = document.getElementById("os") as HTMLSelectElement;
const refererInput = document.getElementById("referer") as HTMLInputElement;
const outputNameInput = document.getElementById("outputName") as HTMLInputElement;
const includeHeadersCheckbox = document.getElementById("includeHeaders") as HTMLInputElement;
const ignorePatternsInput = document.getElementById("ignorePatterns") as HTMLInputElement;
const form = document.getElementById("optionsForm") as HTMLFormElement;
const statusDiv = document.getElementById("status") as HTMLDivElement;

const populateForm = (opts: ExtensionOptions): void => {
  osSelect.value = opts.os;
  refererInput.value = opts.referer;
  outputNameInput.value = opts.defaultOutputName;
  includeHeadersCheckbox.checked = opts.includeHeadersInFfmpeg;
  ignorePatternsInput.value = opts.ignorePatterns.join(", ");
};

const readForm = (): ExtensionOptions => {
  const patternsRaw = ignorePatternsInput.value || "";
  const patterns = patternsRaw
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);

  return {
    os: (osSelect.value as ExtensionOptions["os"]) || DEFAULT_OPTIONS.os,
    referer: refererInput.value || DEFAULT_OPTIONS.referer,
    includeHeadersInFfmpeg: includeHeadersCheckbox.checked,
    defaultOutputName: outputNameInput.value || DEFAULT_OPTIONS.defaultOutputName,
    ignorePatterns: patterns.length ? patterns : DEFAULT_OPTIONS.ignorePatterns
  };
};

document.addEventListener("DOMContentLoaded", async () => {
  const opts = await loadOptions();
  populateForm(opts);
});

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const opts = readForm();
  await saveOptions(opts);
  statusDiv.textContent = "Options saved!";
  setTimeout(() => {
    statusDiv.textContent = "";
  }, 1500);
});
