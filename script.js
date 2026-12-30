/* ============================================================
   PlainDraft — Client-Side Generative Drafting & Concept Demo
   No external API calls. Parses user notes and streams output
   with temperature-weighted phrasing choices.
   ============================================================ */

const SAMPLES = {
  product: `Q4 checkout reliability sync - Tuesday 10:30
- Attendees: Maya, Devon, Priya, Sam
- Checkout timeout errors dropped from 1.8% to 0.4% after queue tuning
- Decision: Keep current retry policy through peak traffic week
- Risk: Third-party payment sandbox is unstable; delays automated regression suite
- Action: Devon to document rollback steps by Thursday
- Action: Priya to review alert thresholds with on-call lead by Friday
- Next check-in: Monday 10:00 AM to review load-test numbers`,

  client: `Northbridge Onboarding Call - Notes
- Spoke with Claire (Operations) and Thomas (IT)
- They want SSO configured before rolling out to 45 regional staff
- Confirmed: Pilot group starts Jan 12 with finance team only
- Open question: Do they need CSV export permissions enabled for managers?
- Risk: Security questionnaire still pending legal review on their side
- Todo: Maya to send SSO setup guide by Wednesday
- Todo: Schedule 30-min walkthrough once IT confirms identity provider
- Overall sentiment is steady and constructive`
};

const EXPLORER_PROMPTS = {
  deadline: {
    prefix: "Based on the current pace, we expect to finalize the rollout by",
    candidates: [
      { token: "Friday", logit: 3.4 },
      { token: "Thursday", logit: 2.5 },
      { token: "next week", logit: 2.1 },
      { token: "Monday", logit: 1.5 },
      { token: "month-end", logit: 0.9 }
    ]
  },
  decision: {
    prefix: "After reviewing the load-test results, the team agreed to",
    candidates: [
      { token: "proceed", logit: 3.2 },
      { token: "pause", logit: 2.3 },
      { token: "keep", logit: 2.0 },
      { token: "revise", logit: 1.6 },
      { token: "defer", logit: 1.0 }
    ]
  },
  risk: {
    prefix: "The primary blocker remaining before launch is an unresolved",
    candidates: [
      { token: "dependency", logit: 3.3 },
      { token: "approval", logit: 2.6 },
      { token: "issue", logit: 2.1 },
      { token: "question", logit: 1.4 },
      { token: "constraint", logit: 0.8 }
    ]
  }
};

// DOM references
const formatSelect = document.getElementById("formatSelect");
const toneSelect = document.getElementById("toneSelect");
const lengthSelect = document.getElementById("lengthSelect");
const tempRange = document.getElementById("tempRange");
const tempValue = document.getElementById("tempValue");

const sourceInput = document.getElementById("sourceInput");
const inputMeta = document.getElementById("inputMeta");
const outputSurface = document.getElementById("outputSurface");
const outputMeta = document.getElementById("outputMeta");
const genStatus = document.getElementById("genStatus");

const generateBtn = document.getElementById("generateBtn");
const regenerateBtn = document.getElementById("regenerateBtn");
const clearBtn = document.getElementById("clearBtn");
const copyBtn = document.getElementById("copyBtn");

const promptTabs = document.querySelectorAll(".prompt-tab");
const explorerTemp = document.getElementById("explorerTemp");
const explorerTempVal = document.getElementById("explorerTempVal");
const promptText = document.getElementById("promptText");
const tokenBars = document.getElementById("tokenBars");
const distributionNote = document.getElementById("distributionNote");

let streamTimer = null;
let lastGeneratedText = "";
let activePromptKey = "deadline";

// Helpers
function estimateTokens(text) {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  // Rough English BPE heuristic (~1.3 tokens per word)
  const words = trimmed.split(/\s+/).length;
  return Math.max(1, Math.round(words * 1.3));
}

function countWords(text) {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

function updateInputMeta() {
  const text = sourceInput.value;
  inputMeta.textContent = `${countWords(text)} words · ~${estimateTokens(text)} tokens`;
}

function chooseVariant(options, temp) {
  if (options.length === 1) return options[0];
  // Low temperature strongly favors index 0; higher temperature samples across options
  const weights = options.map((_, idx) => Math.exp((-idx * 1.15) / Math.max(0.12, temp)));
  const total = weights.reduce((a, b) => a + b, 0);
  let r = Math.random() * total;
  for (let i = 0; i < options.length; i++) {
    r -= weights[i];
    if (r <= 0) return options[i];
  }
  return options[0];
}

function cleanLine(line) {
  return line.replace(/^[-*•–\d.)\s]+/, "").trim();
}

function parseNotes(raw) {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const parsed = {
    title: "",
    attendees: "",
    decisions: [],
    actions: [],
    risks: [],
    questions: [],
    nextSteps: [],
    facts: []
  };

  lines.forEach((line, index) => {
    const cleaned = cleanLine(line);
    const lower = cleaned.toLowerCase();

    if (
      index === 0 &&
      !/^[-*•]/.test(line) &&
      cleaned.length < 75 &&
      !/(action|todo|risk|decision|next|question|confirmed|attendees)/i.test(cleaned)
    ) {
      parsed.title = cleaned;
      return;
    }

    if (/^(attendees|participants)\s*[:\-]\s*/i.test(cleaned)) {
      parsed.attendees = cleaned.replace(/^(attendees|participants)\s*[:\-]\s*/i, "");
    } else if (/^spoke with\s+/i.test(cleaned)) {
      parsed.attendees = cleaned.replace(/^spoke with\s+/i, "");
    } else if (/^(action|todo|follow[- ]?up|owner)\s*[:\-]\s*/i.test(cleaned)) {
      parsed.actions.push(cleaned.replace(/^(action|todo|follow[- ]?up|owner)\s*[:\-]\s*/i, ""));
    } else if (/^(decision|agreed|confirmed|resolved)\s*[:\-]\s*/i.test(cleaned)) {
      parsed.decisions.push(cleaned.replace(/^(decision|agreed|confirmed|resolved)\s*[:\-]\s*/i, ""));
    } else if (/^(risk|blocker|issue|concern|delay)\s*[:\-]\s*/i.test(cleaned)) {
      parsed.risks.push(cleaned.replace(/^(risk|blocker|issue|concern|delay)\s*[:\-]\s*/i, ""));
    } else if (/^(open question|question|q)\s*[:\-]\s*/i.test(cleaned) || lower.endsWith("?")) {
      parsed.questions.push(cleaned.replace(/^(open question|question|q)\s*[:\-]\s*/i, ""));
    } else if (/^next check[- ]?in\s*[:\-]\s*/i.test(cleaned)) {
      parsed.nextSteps.push(`Check-in: ${cleaned.replace(/^next check[- ]?in\s*[:\-]\s*/i, "")}`);
    } else if (/^(next( step)?|follow up|schedule)\b/i.test(cleaned)) {
      parsed.nextSteps.push(cleaned.replace(/^next( step)?\s*[:\-]\s*/i, ""));
    } else {
      parsed.facts.push(cleaned);
    }
  });

  if (!parsed.title) {
    parsed.title = parsed.facts.length
      ? parsed.facts[0].slice(0, 56) + (parsed.facts[0].length > 56 ? "..." : "")
      : "Project Notes";
  }

  return parsed;
}

function formatBullets(items, fallback) {
  if (!items.length) return fallback ? `- ${fallback}` : "";
  return items.map((item) => `- ${item}`).join("\n");
}

function synthesizeDraft(raw, { format, tone, length, temp }) {
  const data = parseNotes(raw);
  const subject = data.title.replace(/\s*[-–]\s*notes$/i, "").trim();

  const openers = {
    concise: [
      "Key points and agreed next steps:",
      "Summary of the latest discussion:",
      "Snapshot of outcomes and follow-ups:"
    ],
    formal: [
      "Please find below a structured summary of the discussion and resulting commitments.",
      "The following record outlines the primary outcomes, open risks, and assigned actions.",
      "This brief consolidates the decisions and next steps noted during our review."
    ],
    plain: [
      "Here is a straightforward recap of what we covered and what happens next.",
      "Quick rundown of where things stand and who is handling each follow-up.",
      "Plain-language summary of the notes below."
    ]
  };

  const closers = {
    concise: [
      "Flag any corrections before the next check-in.",
      "Reply with updates if priorities shift.",
      "Reach out if any item needs reassignment."
    ],
    formal: [
      "Please advise if any item requires clarification prior to the next milestone review.",
      "Kindly confirm ownership of assigned actions and note any material changes.",
      "Updates regarding open items will be reviewed at the next scheduled meeting."
    ],
    plain: [
      "Let me know if I missed anything or got a date wrong.",
      "Send a quick note if any of these items have changed.",
      "Happy to adjust the plan if anything new comes up."
    ]
  };

  const opener = chooseVariant(openers[tone], temp);
  const closer = chooseVariant(closers[tone], temp);

  const includeDetailed = length === "detailed";
  const includeStandard = length === "standard" || includeDetailed;

  const sections = [];

  if (format === "meeting") {
    sections.push(`${subject}`);
    if (data.attendees && includeStandard) {
      sections.push(`Participants: ${data.attendees}`);
    }
    sections.push("");
    sections.push(opener);

    if (data.facts.length) {
      sections.push("\nOverview");
      sections.push(formatBullets(length === "short" ? data.facts.slice(0, 2) : data.facts));
    }

    if (data.decisions.length) {
      sections.push("\nDecisions");
      sections.push(formatBullets(data.decisions));
    }

    if (data.actions.length) {
      sections.push("\nAction items");
      sections.push(formatBullets(data.actions));
    }

    if (includeStandard && (data.risks.length || data.questions.length)) {
      sections.push("\nRisks & open questions");
      sections.push(formatBullets([...data.risks, ...data.questions]));
    }

    if (includeDetailed && data.nextSteps.length) {
      sections.push("\nNext check-in");
      sections.push(formatBullets(data.nextSteps));
    }

    if (includeStandard) {
      sections.push(`\n${closer}`);
    }
  } else if (format === "status") {
    const statusLabel = data.risks.length ? "In progress (monitoring risk)" : "On track";
    sections.push(`Status Update — ${subject}`);
    sections.push(`Current state: ${statusLabel}`);
    sections.push("");
    sections.push(opener);

    if (data.facts.length || data.decisions.length) {
      sections.push("\nProgress");
      const progressItems = [...data.facts, ...data.decisions];
      sections.push(formatBullets(length === "short" ? progressItems.slice(0, 2) : progressItems));
    }

    if (data.risks.length) {
      sections.push("\nRisks / blockers");
      sections.push(formatBullets(data.risks));
    }

    if (data.actions.length || data.nextSteps.length) {
      sections.push("\nNext steps");
      const next = [...data.actions, ...data.nextSteps];
      sections.push(formatBullets(length === "short" ? next.slice(0, 2) : next));
    }

    if (includeDetailed && data.questions.length) {
      sections.push("\nOpen questions");
      sections.push(formatBullets(data.questions));
    }

    if (includeStandard) {
      sections.push(`\n${closer}`);
    }
  } else if (format === "email") {
    const greeting = tone === "formal" ? "Hello team," : "Hi everyone,";
    const signOff = tone === "formal" ? "Best regards," : "Best,";

    sections.push(`Subject: Follow-up — ${subject}`);
    sections.push("");
    sections.push(greeting);
    sections.push("");
    sections.push(
      tone === "plain"
        ? `Thanks for your time regarding ${subject}. ${opener}`
        : `Following up on ${subject}. ${opener}`
    );

    if (data.decisions.length || data.facts.length) {
      const keyPoints = [...data.decisions, ...data.facts];
      sections.push("");
      sections.push(formatBullets(length === "short" ? keyPoints.slice(0, 2) : keyPoints));
    }

    if (data.actions.length) {
      sections.push("\nNext actions:");
      sections.push(formatBullets(data.actions));
    }

    if (includeStandard && data.risks.length) {
      sections.push("\nItems to watch:");
      sections.push(formatBullets(data.risks));
    }

    if (includeDetailed && data.questions.length) {
      sections.push("\nOpen questions:");
      sections.push(formatBullets(data.questions));
    }

    sections.push("");
    sections.push(closer);
    sections.push("");
    sections.push(signOff);
  } else {
    // Decision brief
    sections.push(`Decision Brief: ${subject}`);
    sections.push("");
    sections.push("Context");
    sections.push(
      data.facts.length
        ? data.facts.join(". ") + (data.facts[data.facts.length - 1].endsWith(".") ? "" : ".")
        : opener
    );

    sections.push("\nAgreed direction");
    sections.push(
      data.decisions.length
        ? formatBullets(data.decisions)
        : "- No formal decision recorded in the source notes yet."
    );

    if (includeStandard && (data.risks.length || data.questions.length)) {
      sections.push("\nConsiderations & open items");
      sections.push(formatBullets([...data.risks, ...data.questions]));
    }

    if (data.actions.length || data.nextSteps.length) {
      sections.push("\nImplementation");
      sections.push(formatBullets([...data.actions, ...data.nextSteps]));
    }

    if (includeDetailed) {
      sections.push(`\nReview note\n${closer}`);
    }
  }

  return sections.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function stopStream() {
  if (streamTimer) {
    clearTimeout(streamTimer);
    streamTimer = null;
  }
  outputSurface.classList.remove("is-streaming");
}

function streamText(text, temp) {
  stopStream();
  lastGeneratedText = text;
  outputSurface.textContent = "";
  outputSurface.classList.add("is-streaming");
  genStatus.textContent = "Generating...";
  generateBtn.disabled = true;
  regenerateBtn.disabled = true;
  copyBtn.disabled = true;

  // Split into natural small chunks to mirror token streaming
  const tokens = text.match(/(\S+\s*|\n+)/g) || [text];
  let idx = 0;

  function step() {
    if (idx >= tokens.length) {
      stopStream();
      genStatus.textContent = "Complete";
      outputMeta.textContent = `${estimateTokens(text)} tokens · temp ${temp.toFixed(1)}`;
      generateBtn.disabled = false;
      regenerateBtn.disabled = false;
      copyBtn.disabled = false;
      return;
    }

    outputSurface.textContent += tokens[idx];
    outputSurface.scrollTop = outputSurface.scrollHeight;
    idx += 1;
    outputMeta.textContent = `${idx} / ${tokens.length} chunks · temp ${temp.toFixed(1)}`;

    const delay = tokens[idx - 1].includes("\n") ? 28 : 16 + Math.random() * 14;
    streamTimer = setTimeout(step, delay);
  }

  step();
}

function runGeneration() {
  const raw = sourceInput.value.trim();
  if (!raw) {
    stopStream();
    outputSurface.innerHTML =
      '<p class="output-placeholder">Enter a few rough notes on the left or load a sample note before generating.</p>';
    genStatus.textContent = "Needs input";
    sourceInput.focus();
    return;
  }

  const temp = parseFloat(tempRange.value);
  const draft = synthesizeDraft(raw, {
    format: formatSelect.value,
    tone: toneSelect.value,
    length: lengthSelect.value,
    temp
  });

  streamText(draft, temp);
}

// Next-token softmax probability explorer
function softmax(logits, temperature) {
  const scaled = logits.map((z) => z / Math.max(0.1, temperature));
  const maxVal = Math.max(...scaled);
  const exps = scaled.map((z) => Math.exp(z - maxVal));
  const sum = exps.reduce((a, b) => a + b, 0);
  return exps.map((e) => (e / sum) * 100);
}

function renderExplorer() {
  const promptData = EXPLORER_PROMPTS[activePromptKey];
  const temp = parseFloat(explorerTemp.value);
  explorerTempVal.textContent = temp.toFixed(1);

  promptText.innerHTML = `${promptData.prefix}<span class="prompt-blank">___</span>.`;

  const probs = softmax(
    promptData.candidates.map((c) => c.logit),
    temp
  );

  tokenBars.innerHTML = promptData.candidates
    .map((candidate, index) => {
      const pct = probs[index];
      return `
        <div class="token-row">
          <span class="token-word">"${candidate.token}"</span>
          <div class="token-track">
            <div class="token-fill" style="width: ${pct.toFixed(1)}%"></div>
          </div>
          <span class="token-pct">${pct.toFixed(1)}%</span>
        </div>
      `;
    })
    .join("");

  if (temp <= 0.4) {
    distributionNote.textContent = "Low temperature: probability concentrates sharply on the top candidate.";
  } else if (temp <= 0.9) {
    distributionNote.textContent = "Balanced temperature: the leading word dominates while alternatives stay viable.";
  } else {
    distributionNote.textContent = "High temperature: scores flatten, increasing variation and unpredictability.";
  }
}

// Event listeners
document.querySelectorAll("[data-sample]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const key = btn.getAttribute("data-sample");
    if (SAMPLES[key]) {
      sourceInput.value = SAMPLES[key];
      updateInputMeta();
      genStatus.textContent = "Ready";
    }
  });
});

sourceInput.addEventListener("input", updateInputMeta);

tempRange.addEventListener("input", () => {
  const val = parseFloat(tempRange.value).toFixed(1);
  tempValue.textContent = val;
  if (!streamTimer) {
    outputMeta.textContent = `${estimateTokens(lastGeneratedText)} tokens · temp ${val}`;
  }
});

generateBtn.addEventListener("click", runGeneration);
regenerateBtn.addEventListener("click", runGeneration);

clearBtn.addEventListener("click", () => {
  stopStream();
  sourceInput.value = "";
  lastGeneratedText = "";
  updateInputMeta();
  outputSurface.innerHTML =
    '<p class="output-placeholder">Choose a format and click <strong>Generate draft</strong> to synthesize a structured document from your source notes.</p>';
  outputMeta.textContent = `0 tokens · temp ${parseFloat(tempRange.value).toFixed(1)}`;
  genStatus.textContent = "Ready";
  generateBtn.disabled = false;
  regenerateBtn.disabled = true;
  copyBtn.disabled = true;
});

copyBtn.addEventListener("click", async () => {
  if (!lastGeneratedText) return;
  const showCopied = () => {
    const prev = copyBtn.textContent;
    copyBtn.textContent = "Copied";
    setTimeout(() => {
      copyBtn.textContent = prev;
    }, 1500);
  };
  try {
    await navigator.clipboard.writeText(lastGeneratedText);
    showCopied();
  } catch {
    const helper = document.createElement("textarea");
    helper.value = lastGeneratedText;
    helper.setAttribute("readonly", "");
    helper.style.position = "absolute";
    helper.style.left = "-9999px";
    document.body.appendChild(helper);
    helper.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(helper);
    if (ok) {
      showCopied();
    } else {
      genStatus.textContent = "Copy unavailable";
    }
  }
});

promptTabs.forEach((tab) => {
  tab.addEventListener("click", () => {
    activePromptKey = tab.getAttribute("data-prompt");
    promptTabs.forEach((t) => {
      const isActive = t === tab;
      t.classList.toggle("active", isActive);
      t.setAttribute("aria-selected", String(isActive));
    });
    renderExplorer();
  });
});

explorerTemp.addEventListener("input", renderExplorer);

// Initialize with one calm example ready to try immediately
sourceInput.value = SAMPLES.product;
updateInputMeta();
renderExplorer();
