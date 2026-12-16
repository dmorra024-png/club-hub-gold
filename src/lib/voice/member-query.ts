/** A shared, pure normalizer for member voice searches in browser and server. */
export function spokenMemberQuery(input: string) {
  // Voice commands are optional: do not strip a real surname like "De Luca".
  // Only strip grammatical prefixes once an explicit search/open intent exists.
  // Match command grammar accent-insensitively without altering real names.
  // Normalizing a *name* would lose accents in the UI and could change identity.
  let value = input.trim().replace(/^[¿¡\s]+|[?.!\s]+$/g, "");
  const commandPatterns = [
    /^(?:por favor|per favore|please)\s*,?\s*/iu,
    /^(?:(?:puedes|potresti|puoi|can you|could you|would you)\s+)?(?:(?:quiero|necesito|vorrei|voglio)\s+(?:que\s+)?)?(?:abre|abrir|apri|aprimi|apre|busca|buscar|buscame|cerca|cercami|trova|trovami|encuentra|encuentrame|encontrar|mostrar|mostra|muestrame|ver|vedere|cercare|trovare|find me|find|search for|look up|show me|open)\s+/iu,
    /^(?:a|al)\s+/iu,
    /^(?:(?:la|el|lo|il|i|los|una|un|the)\s+)?(?:(?:ficha|scheda|perfil|profile|datos|dati)\s+)?(?:(?:del|de|della|di|al|of)\s+)?(?:socio|socia|soci|miembro|member)\s+(?:(?:de\s+nombre|di\s+nome|named|called)\s+)?/iu,
    /^(?:(?:la|el|the)\s+)?(?:ficha|scheda|perfil|profile)\s+(?:del|de|di|of)\s+/iu,
    /^(?:que\s+se\s+llama|che\s+si\s+chiama|llamado|llamada|de\s+nombre|di\s+nome|nombre)\s+/iu,
  ];
  // Convert the grammar to an accent-insensitive matching shadow while
  // removing an equivalent number of original Unicode characters.
  const unaccented = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  value = value.replace(/^(?:por favor|per favore|please)\s*,?\s*/iu, "");
  const original = value;
  const command = commandPatterns[1].exec(unaccented(value));
  if (!command) return original;
  value = value.slice([...unaccented(value).slice(0, command[0].length)].length);
  for (const rx of commandPatterns.slice(2)) {
    const shadow = unaccented(value);
    const match = rx.exec(shadow);
    if (match) value = value.slice(match[0].length);
  }
  return value.trim();
}

/** One insertion/deletion or substitution in a sufficiently long name is a
 * suggestion only. Never apply fuzzy matching to member identifiers. */
export function suggestMembers<T extends { first_name: string; last_name: string }>(
  text: string,
  rows: readonly T[],
) {
  const normalize = (s: string) => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").trim();
  const q = normalize(text);
  if (!/^[\p{L}'’ -]{5,80}$/u.test(q)) return [];
  const similar = (value: string) => {
    let a = normalize(value),
      b = q;
    if (a === b || Math.abs(a.length - b.length) > 1) return false;
    if (a.length < b.length) [a, b] = [b, a];
    let i = 0;
    while (i < b.length && a[i] === b[i]) i++;
    return a.slice(i + 1) === b.slice(i + (a.length === b.length ? 1 : 0));
  };
  return rows
    .filter((r) => [r.first_name, r.last_name, r.first_name + " " + r.last_name].some(similar))
    .slice(0, 7);
}
