"use strict";
const test = require("node:test");
const assert = require("node:assert");
const { cleanHtml, frenchDate, sortNews } = require("../src/renderer/news");

test("la mise en forme permise est gardee, les attributs sont retires", () => {
  assert.strictEqual(cleanHtml('<div class="x" style="color:red"><b>Minimale</b><ul><li>i5 8e gén. &amp; 8 Go</li></ul>ligne<br/></div>'),
    "<div><b>Minimale</b><ul><li>i5 8e gén. &amp; 8 Go</li></ul>ligne<br></div>");
});

test("scripts, evenements, images et liens dangereux ne passent pas", () => {
  const bad = [
    '<script>alert(1)</script>', '<img src=x onerror=alert(1)>', '<svg onload=alert(1)><a href="https://a.test">x</a></svg>', '<iframe src="https://x.test"></iframe>',
    '<a href="javascript:alert(1)">x</a>', '<a href="JaVaScRiPt:alert(1)">x</a>', '<a href="data:text/html,x">x</a>', '<a href="file:///c:/windows">x</a>', '<a href="//x.test">x</a>',
    '<p onclick="alert(1)">x</p>', '<div title="a>b" onmouseover=alert(1)>x</div>', '<<script>script>alert(1)', '<!--<img onerror=x>-->', '<p/onclick=alert(1)>x', '<img src=x onerror=alert(1)'
  ];
  for (const html of bad) {
    const out = cleanHtml(html);
    // aucune balise hors liste, aucun attribut sauf href http(s)
    for (const tag of out.match(/<[^>]*>/g) || []) assert.match(tag, /^<(\/?(p|div|br|b|strong|i|em|u|s|span|ul|ol|li|a)|a href="https?:\/\/[^"]*")>$/, `${html} -> ${out}`);
  }
  assert.strictEqual(cleanHtml('<a href="https://la-papeterie.fr/?a=1&amp;b=2" target="_blank" onclick="x()">site</a>'), '<a href="https://la-papeterie.fr/?a=1&amp;b=2">site</a>');
});

test("balises mal fermees : toujours equilibrees", () => {
  assert.strictEqual(cleanHtml("<ul><li><b>a</ul></div></p>b"), "<ul><li><b>a</b></li></ul>b");
  assert.strictEqual(cleanHtml("<div><div>a"), "<div><div>a</div></div>");
});

test("dates en francais, epinglees en haut puis de la plus recente a la plus ancienne", () => {
  assert.strictEqual(frenchDate({ publish_date: "12-28-2026" }), "28 décembre 2026");
  assert.strictEqual(frenchDate({ date: "2027-01-01", publish_date: "x" }), "1er janvier 2027");
  assert.strictEqual(frenchDate({}), "");
  const sorted = sortNews([
    { title: "vieille", publish_date: "01-05-2026" }, { title: "a", date: "2026-12-28" }, null, { title: "sans date" },
    { title: "b", publish_date: "12-28-2026" }, { title: "pin", date: "2026-01-01", pinned: true }, { title: "neuve", date: "2027-01-02" }
  ]);
  assert.deepStrictEqual(sorted.map((n) => n.title), ["pin", "neuve", "a", "b", "vieille", "sans date"]);
  assert.deepStrictEqual(sortNews("pas une liste"), []);
  // meme jour : ordre du fichier pour une instance ; inverse pour news.json (ajout a la fin)
  const day = (title, extra) => ({ title, publish_date: "12-29-2026", ...extra });
  const file = [day("pin", { pinned: true }), day("1"), day("2"), day("3")];
  assert.deepStrictEqual(sortNews(file).map((n) => n.title), ["pin", "1", "2", "3"]);
  assert.deepStrictEqual(sortNews(file, { appended: true }).map((n) => n.title), ["pin", "3", "2", "1"]);
  assert.deepStrictEqual(sortNews({ 0: day("1"), 2: day("2") }).map((n) => n.title), ["1", "2"]);
});
