// Keep in sync with auth-worker/src/player-identity.ts — the worker cannot import this module.

const GIVEN_ALIASES = {
  jeff: "jeffrey",
  jeffrey: "jeffrey",
  jon: "jonathan",
  jonathan: "jonathan",
  mike: "michael",
  michael: "michael",
  pj: "pj",
  tj: "tj",
};

// Club nicknames that cannot be inferred from the legal name.
const KNOWN_NICKNAMES = {
  jackie: "jarrett wallace",
};

function nameWithoutQuotes(name) {
  return String(name || "").replace(/"[^"]*"/g, " ");
}

function foldLetters(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "");
}

export function compactPlayerName(name) {
  return foldLetters(nameWithoutQuotes(name)).replace(/[^\p{L}\p{N}]+/gu, "");
}

export function playerNameTokens(name) {
  return foldLetters(nameWithoutQuotes(name))
    .replace(/[^\p{L}]+/gu, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function quotedNicknames(name) {
  const out = [];
  const re = /"([^"]+)"/g;
  const source = String(name || "");
  let match;
  while ((match = re.exec(source))) {
    for (const token of foldLetters(match[1] || "")
      .replace(/[^\p{L}]+/gu, " ")
      .trim()
      .split(/\s+/)
      .filter((token) => token.length > 1)) {
      out.push(token);
    }
  }
  return out;
}

function lastToken(tokens) {
  for (let i = tokens.length - 1; i >= 0; i--) {
    if (tokens[i] && tokens[i].length > 1) return tokens[i];
  }
  return tokens[tokens.length - 1] || "";
}

function givenAlias(token) {
  return GIVEN_ALIASES[token] || token;
}

function expandKnownNickname(name) {
  const compact = compactPlayerName(name);
  const fromCompact = KNOWN_NICKNAMES[compact];
  if (fromCompact) return fromCompact;
  const tokens = playerNameTokens(name);
  const fromToken = tokens.length === 1 ? KNOWN_NICKNAMES[tokens[0]] : "";
  return fromToken || name;
}

export function preferredPlayerName(names) {
  return [...names].filter((name) => String(name || "").trim()).sort((left, right) => {
    const leftTokens = playerNameTokens(left).length;
    const rightTokens = playerNameTokens(right).length;
    if (rightTokens !== leftTokens) return rightTokens - leftTokens;
    return String(right).length - String(left).length;
  })[0] || "";
}

export function playersMatch(left, right) {
  const a = expandKnownNickname(String(left || "").trim());
  const b = expandKnownNickname(String(right || "").trim());
  if (!a || !b) return false;
  const compactA = compactPlayerName(a);
  const compactB = compactPlayerName(b);
  if (compactA && compactB && compactA === compactB) return true;

  const tokensA = playerNameTokens(a);
  const tokensB = playerNameTokens(b);
  if (!tokensA.length || !tokensB.length) return false;

  const nicksA = quotedNicknames(a);
  const nicksB = quotedNicknames(b);
  if (tokensA.length === 1 && nicksB.includes(tokensA[0])) return true;
  if (tokensB.length === 1 && nicksA.includes(tokensB[0])) return true;

  const lastA = lastToken(tokensA);
  const lastB = lastToken(tokensB);
  if (tokensA.length === 1 && lastA.length > 2 && lastA === lastB) return true;
  if (tokensB.length === 1 && lastB.length > 2 && lastA === lastB) return true;

  if (tokensA.length === 1 && tokensB.length >= 2 && tokensA[0].length > 1 && tokensA[0] === tokensB[0]) return true;
  if (tokensB.length === 1 && tokensA.length >= 2 && tokensB[0].length > 1 && tokensA[0] === tokensB[0]) return true;

  if (givenAlias(tokensA[0]) !== givenAlias(tokensB[0])) return false;
  if (lastA && lastA === lastB) return true;
  if (tokensA.length >= 2 && tokensB.length >= 2) {
    const initA = tokensA[tokensA.length - 1];
    const initB = tokensB[tokensB.length - 1];
    if (initA.length === 1 && lastB.startsWith(initA)) return true;
    if (initB.length === 1 && lastA.startsWith(initB)) return true;
  }
  return false;
}

function metaFor(raw) {
  const label = String(raw || "").trim();
  const expanded = expandKnownNickname(label);
  const compact = compactPlayerName(expanded);
  const tokens = playerNameTokens(expanded);
  const nicks = quotedNicknames(expanded);
  const last = lastToken(tokens);
  const first = tokens[0] || "";
  const firstAlias = givenAlias(first);
  const rawTokenLen = expanded === label ? tokens.length : playerNameTokens(label).length;
  return { label, expanded, compact, tokens, nicks, last, first, firstAlias, rawTokenLen, rawLen: label.length };
}

function metasMatch(a, b) {
  if (!a.expanded || !b.expanded) return false;
  if (a.compact && b.compact && a.compact === b.compact) return true;
  const tokensA = a.tokens;
  const tokensB = b.tokens;
  if (!tokensA.length || !tokensB.length) return false;
  if (tokensA.length === 1 && b.nicks.includes(a.first)) return true;
  if (tokensB.length === 1 && a.nicks.includes(b.first)) return true;
  const lastA = a.last;
  const lastB = b.last;
  if (tokensA.length === 1 && lastA.length > 2 && lastA === lastB) return true;
  if (tokensB.length === 1 && lastB.length > 2 && lastA === lastB) return true;
  if (tokensA.length === 1 && tokensB.length >= 2 && a.first.length > 1 && a.first === b.first) return true;
  if (tokensB.length === 1 && tokensA.length >= 2 && b.first.length > 1 && a.first === b.first) return true;
  if (a.firstAlias !== b.firstAlias) return false;
  if (lastA && lastA === lastB) return true;
  if (tokensA.length >= 2 && tokensB.length >= 2) {
    const initA = tokensA[tokensA.length - 1];
    const initB = tokensB[tokensB.length - 1];
    if (initA.length === 1 && lastB.startsWith(initA)) return true;
    if (initB.length === 1 && lastA.startsWith(initB)) return true;
  }
  return false;
}

export function clusterPlayerNames(names) {
  const labels = [];
  for (const name of names || []) {
    const label = String(name || "").trim();
    if (label) labels.push(label);
  }
  const unique = [...new Set(labels)];
  const metaByName = new Map();
  for (const name of unique) metaByName.set(name, metaFor(name));

  const parent = new Map();
  const activeRoots = new Set(unique);
  for (const name of unique) parent.set(name, name);

  function find(name) {
    if (!parent.has(name)) parent.set(name, name);
    let current = name;
    while (parent.get(current) !== current) {
      parent.set(current, parent.get(parent.get(current)));
      current = parent.get(current);
    }
    return current;
  }

  function union(left, right) {
    const rootLeft = find(left);
    const rootRight = find(right);
    if (rootLeft === rootRight) return;
    const mLeft = metaByName.get(rootLeft);
    const mRight = metaByName.get(rootRight);
    const keepLeft = mLeft.rawTokenLen !== mRight.rawTokenLen
      ? mLeft.rawTokenLen > mRight.rawTokenLen
      : mLeft.rawLen >= mRight.rawLen;
    const keep = keepLeft ? rootLeft : rootRight;
    const drop = keepLeft ? rootRight : rootLeft;
    parent.set(drop, keep);
    activeRoots.delete(drop);
  }

  const byCompact = new Map();
  for (const name of labels) {
    const compact = metaByName.get(name).compact;
    if (!compact) continue;
    const existing = byCompact.get(compact);
    if (existing) union(name, existing);
    else byCompact.set(compact, name);
  }

  const shorterFirst = [...unique].sort((left, right) => {
    const mLeft = metaByName.get(left);
    const mRight = metaByName.get(right);
    return (mLeft.rawTokenLen - mRight.rawTokenLen) || (mLeft.rawLen - mRight.rawLen);
  });
  for (const name of shorterFirst) {
    const nameMeta = metaByName.get(name);
    const selfRoot = find(name);
    let match = null;
    let matchCount = 0;
    for (const other of activeRoots) {
      if (other === selfRoot) continue;
      if (metasMatch(nameMeta, metaByName.get(other))) {
        match = other;
        matchCount += 1;
        if (matchCount > 1) break;
      }
    }
    if (matchCount !== 1) continue;
    const otherMeta = metaByName.get(match);
    if (nameMeta.rawTokenLen > otherMeta.rawTokenLen) continue;
    if (nameMeta.rawTokenLen === otherMeta.rawTokenLen && nameMeta.rawLen >= otherMeta.rawLen) continue;
    union(name, match);
  }

  const clustered = new Map();
  for (const name of labels) clustered.set(name, find(name));
  return clustered;
}

export function resolvePlayerName(name, roster) {
  const label = String(name || "").trim();
  if (!label) return "";
  const names = [label, ...(Array.isArray(roster) ? roster : [])];
  const clustered = clusterPlayerNames(names);
  const canonical = clustered.get(label) || label;
  const rosterHit = (Array.isArray(roster) ? roster : []).find((row) => clustered.get(String(row || "").trim()) === canonical);
  return rosterHit || canonical;
}
