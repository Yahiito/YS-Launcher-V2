"use strict";

/* Nouvelles de l'accueil : tri, date en francais et nettoyage du HTML. Charge par la page et par les tests. */
(function (root) {
  const ALLOWED = new Set(["p", "div", "br", "b", "strong", "i", "em", "u", "s", "span", "ul", "ol", "li", "a"]);
  const DROPPED = /<(script|style|iframe|object|embed|template|noscript|svg|math|textarea|title)\b[\s\S]*?(<\/\1\s*>|$)/gi;
  const TAG = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
  const MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];

  const escapeText = (text) => text
    .replace(/&(?!(#\d+|#x[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);)/g, "&amp;")
    .replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

  function link(attributes) {
    const found = attributes.match(/(?:^|[\s/])href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i);
    const raw = found ? (found[1] ?? found[2] ?? found[3]).replace(/&amp;/g, "&").trim() : "";
    if (!/^https?:\/\//i.test(raw)) return "";
    try {
      const url = new URL(raw);
      return /^https?:$/.test(url.protocol) ? url.href : "";
    } catch {
      return "";
    }
  }

  /*
   * Le resultat est reconstruit de zero : seules les balises permises, sans aucun attribut (hormis le lien http(s)
   * d'un <a>), tout le reste devient du texte echappe. Les balises sont toujours refermees.
   */
  function cleanHtml(html) {
    const source = String(html ?? "").replace(/<!--[\s\S]*?(-->|$)/g, "").replace(DROPPED, "");
    const open = [];
    let out = "";
    let last = 0;
    for (const match of source.matchAll(TAG)) {
      out += escapeText(source.slice(last, match.index));
      last = match.index + match[0].length;
      const [, closing, rawName, attributes] = match;
      const name = rawName.toLowerCase();
      if (!ALLOWED.has(name)) continue;
      if (name === "br") {
        out += "<br>";
      } else if (closing) {
        const at = open.lastIndexOf(name);
        if (at >= 0) while (open.length > at) out += `</${open.pop()}>`;
      } else if (name === "a") {
        const href = link(attributes);
        out += href ? `<a href="${escapeText(href)}">` : "<a>";
        open.push(name);
      } else {
        out += `<${name}>`;
        open.push(name);
      }
    }
    out += escapeText(source.slice(last));
    while (open.length) out += `</${open.pop()}>`;
    return out;
  }

  /* [annee, mois, jour] d'apres `date` (AAAA-MM-JJ) ou `publish_date` (m-d-Y), sinon null. */
  function dateParts(item) {
    const iso = String(item?.date || "").match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    const us = String(item?.publish_date || "").match(/^(\d{1,2})-(\d{1,2})-(\d{4})$/);
    const parts = iso ? [+iso[1], +iso[2], +iso[3]] : us ? [+us[3], +us[1], +us[2]] : null;
    return parts && parts[1] >= 1 && parts[1] <= 12 && parts[2] >= 1 && parts[2] <= 31 ? parts : null;
  }

  function frenchDate(item) {
    const parts = dateParts(item);
    if (!parts) return String(item?.publish_date || "");
    return `${parts[2] === 1 ? "1er" : parts[2]} ${MONTHS[parts[1] - 1]} ${parts[0]}`;
  }

  const isPinned = (item) => [true, 1, "1", "true"].includes(item?.pinned);
  const dayKey = (item) => {
    const parts = dateParts(item);
    return parts ? parts[0] * 10000 + parts[1] * 100 + parts[2] : 0;
  };

  /*
   * Epinglees d'abord, puis de la plus recente a la plus ancienne. A date egale : l'ordre du fichier (celui des
   * nouvelles d'instance va de la plus recente a la plus ancienne), ou l'inverse avec `appended` (news.json, ou le
   * site ajoute a la fin). Accepte aussi un objet {"0":..,"2":..}.
   */
  function sortNews(list, { appended = false } = {}) {
    const items = Array.isArray(list) ? list : list && typeof list === "object" ? Object.values(list) : [];
    const kept = items.filter((item) => item && typeof item === "object" && (item.title || item.content));
    if (appended) kept.reverse();
    return kept.sort((a, b) => Number(isPinned(b)) - Number(isPinned(a)) || dayKey(b) - dayKey(a));
  }

  const api = { cleanHtml, frenchDate, sortNews, isPinned };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.ysNews = api;
})(this);
