const $ = (id) => document.getElementById(id);
const all = (s) => [...document.querySelectorAll(s)];
const esc = (value) =>
  String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
const html = (id, v) => {
  if ($(id).innerHTML !== v) $(id).innerHTML = v;
};
const say = (id, v) => ($(id).textContent = v);
const visible = (id, v) => ($(id).hidden = !v);
function badge(b) {
  const v = b?.outcome;
  const style =
    { 4: "four", 6: "six", W: "wicket", Wd: "extra", Nb: "extra" }[v] ||
    (!v ? "blank" : "");
  return '<span class="ball ' + style + '">' + (v ?? "") + "</span>";
}
function empty(icon, title, body) {
  return (
    '<div class="empty"><img src="/icons/' +
    icon +
    '.svg" alt=""><b>' +
    title +
    "</b>" +
    body +
    "</div>"
  );
}
export { $, all, esc, html, say, visible, badge, empty };
