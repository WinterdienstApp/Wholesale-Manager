// Texte für die Mitteilungen, je Handy in der dort eingestellten Sprache
export const NAMEN = {
  de: { zucker: "Zuckersirup", schoko: "Schokolade", zahnstocher: "Zahnstocher", servietten: "Servietten", teller: "Teller", vollmilch: "Kuvertüre Vollmilch", weiss: "Kuvertüre Weiß" },
  fr: { zucker: "Sirop de sucre", schoko: "Chocolat", zahnstocher: "Cure-dents", servietten: "Serviettes", teller: "Assiettes", vollmilch: "Couverture au lait", weiss: "Couverture blanche" },
  tr: { zucker: "Şerbet", schoko: "Çikolata", zahnstocher: "Kürdan", servietten: "Peçete", teller: "Tabak", vollmilch: "Sütlü kuvertür", weiss: "Beyaz kuvertür" },
};
const T = {
  de: { ruf: "Stand 2: {p}", von: "Gemeldet von {v}", noch: "Noch offen, gemeldet von {v}", arbeit: "Wird hergestellt: {p}", vor: "Wird vorbereitet: {p}", dran: "Stand 1 ist dran", fertig: "Fertig: {p}", holen: "Bitte abholen", test: "Test geklappt", testText: "So kommen Meldungen auch bei gesperrtem Handy an." },
  fr: { ruf: "Stand 2 : {p}", von: "Demandé par {v}", noch: "Toujours en attente, demandé par {v}", arbeit: "En préparation : {p}", vor: "En préparation : {p}", dran: "Le stand 1 s’en occupe", fertig: "Prêt : {p}", holen: "À venir chercher", test: "Test réussi", testText: "Les messages arrivent ainsi même téléphone verrouillé." },
  tr: { ruf: "Stant 2: {p}", von: "Bildiren: {v}", noch: "Hâlâ bekliyor, bildiren: {v}", arbeit: "Hazırlanıyor: {p}", vor: "Hazırlanıyor: {p}", dran: "Stant 1 ilgileniyor", fertig: "Hazır: {p}", holen: "Lütfen teslim alın", test: "Test başarılı", testText: "Bildirimler telefon kilitliyken de böyle gelir." },
};
export const SPRACHEN = Object.keys(T);
export const HERGESTELLT = ["zucker", "schoko"]; // alles andere ist Material
export function satz(sprache, wort, m) {
  const s = Object.hasOwn(T, sprache ?? "") ? sprache : "de";
  const p = m ? (m.sorte === "text" ? m.text : NAMEN[s][m.sorte]) : "";
  return T[s][wort].replace(/\{([pv])\}/g, (_, x) => (x === "p" ? p : (m?.von ?? "")));
}
