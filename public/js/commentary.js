import { $, badge, empty, esc, html, say, visible } from "./dom.js";

const pageSize = 6;

export function setupCommentary(getSnapshot) {
  // Pin the first visible sequence while reading history. A moving array index
  // would shift the reader's page whenever a new delivery arrived.
  let anchor = null;
  let rows = [];
  let start = 0;
  function goTo(index) {
    anchor = index > 0 ? (rows[index]?.seq ?? null) : null;
    render();
  }
  $("older").onclick = () => goTo(start + pageSize);
  $("newer").onclick = () => goTo(start - pageSize);
  $("returnLive").onclick = () => goTo(0);
  $("filter").onchange = () => goTo(0);

  function render() {
    const snapshot = getSnapshot();
    if (!snapshot) return;
    const filter = $("filter").value;
    rows = snapshot.balls
      .filter((b) =>
        filter === "big"
          ? [4, 6].includes(b.runs)
          : filter === "out"
            ? b.wicket
            : true,
      )
      .reverse();
    start = anchor === null ? 0 : rows.findIndex((b) => b.seq === anchor);
    if (start <= 0) {
      start = 0;
      anchor = null;
    }
    const page = rows.slice(start, start + pageSize);
    const totals = new Map();
    for (const b of snapshot.balls) {
      const key = b.innings + "-" + b.over;
      totals.set(key, (totals.get(key) || 0) + b.runs);
    }
    const output = page
      .map((b) => {
        const team = b.innings === 1 ? "IND" : "AUS";
        const end = filter === "all" && (b.overEnd || b.ended);
        const label = b.ended ? "Innings complete" : "End of over " + b.over;
        const summary = end
          ? '<div class="overEnd">' +
            team +
            " " +
            b.score.runs +
            "/" +
            b.score.wickets +
            " · " +
            label +
            " · " +
            totals.get(b.innings + "-" + b.over) +
            " runs this over</div>"
          : "";
        return (
          summary +
          '<div class="event" data-seq="' +
          b.seq +
          '"><small>' +
          (b.over - 1) +
          "." +
          b.ball +
          "</small>" +
          badge(b) +
          "<div><b>" +
          esc(b.bowler) +
          " to " +
          esc(b.batter) +
          "</b><p>" +
          esc(b.commentary) +
          "</p></div></div>"
        );
      })
      .join("");
    html(
      "events",
      output ||
        empty(
          "radio",
          "No matching balls yet",
          "Try another filter or follow the next delivery.",
        ),
    );
    visible("paging", rows.length > pageSize);
    $("newer").disabled = !start;
    $("older").disabled = start + pageSize >= rows.length;
    say(
      "range",
      start + 1 + "–" + (start + page.length) + " of " + rows.length,
    );
    visible("returnLive", start > 0);
    visible("latestLabel", start === 0);
  }
  return render;
}
