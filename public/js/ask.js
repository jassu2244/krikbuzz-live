export function setupAsk({ $, all, say, visible, api, currentRound }) {
  const question = $("question").querySelector("input");
  const thread = $("answer");
  function scrollThread() {
    thread.scrollTop = thread.scrollHeight;
  }
  function bubble(type, text, source = "") {
    const message = document.createElement("div");
    message.className = type;
    const author = document.createElement("small");
    author.textContent = type === "mine" ? "You" : "Krikbuzz";
    const content = document.createElement("p");
    content.textContent = text;
    message.append(author, content);
    if (source) {
      const stamp = document.createElement("small");
      stamp.textContent = source;
      message.append(stamp);
    }
    return message;
  }
  function clearThread() {
    thread.replaceChildren();
    visible("clearThread", false);
    $("questions").classList.remove("compactChips");
    say("speechStatus", "");
  }
  $("clearThread").onclick = () => {
    clearThread();
    question.focus();
  };
  $("askOpen").onclick = () => {
    $("ask").showModal();
    question.focus();
    scrollThread();
  };
  for (const btn of all("#questions button"))
    btn.onclick = () => {
      question.value = btn.textContent;
      $("question").requestSubmit();
    };
  $("question").onsubmit = async (e) => {
    e.preventDefault();
    const text = question.value.trim();
    if (!text) return;
    const round = currentRound();
    const pending = bubble("reply pending", "Reading the scorecard…");
    thread.append(bubble("mine", text), pending);
    question.value = "";
    question.focus();
    say("speechStatus", "");
    visible("clearThread", true);
    $("questions").classList.add("compactChips");
    scrollThread();
    try {
      const data = await api("ask", { question: text });
      pending.replaceWith(
        bubble(
          "reply",
          data.answer,
          "Match " + (data.round ?? round) + " · Through ball #" + data.seq,
        ),
      );
    } catch (error) {
      pending.replaceWith(
        bubble(
          "reply failed",
          "Couldn’t reach the match. Check your connection and try again.",
        ),
      );
    }
    scrollThread();
  };
  const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
  visible("voice", !!Speech);
  $("voice").onclick = () => {
    const mic = new Speech();
    mic.lang = "en-IN";
    mic.onresult = (e) => {
      question.value = e.results[0][0].transcript;
      $("question").requestSubmit();
    };
    mic.onerror = () =>
      say("speechStatus", "Voice unavailable. Type your question instead.");
    say("speechStatus", "Listening…");
    mic.start();
  };

  return clearThread;
}
