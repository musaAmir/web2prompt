/**
 * Reads robots.txt, where a site says which pages automatic readers may open.
 *
 * The page a visitor pastes is their own choice. The pages after it are ours,
 * so those follow the site's rules.
 */

interface Rule {
  allow: boolean;
  path: string;
}

const MAX_RULES = 2_000;

/** `*` stands for any text and a last `$` for the end of the address. */
function matches(pattern: string, path: string): boolean {
  const toEnd = pattern.endsWith("$");
  const parts = (toEnd ? pattern.slice(0, -1) : pattern).split("*");
  if (!path.startsWith(parts[0])) return false;
  let at = parts[0].length;
  for (let i = 1; i < parts.length; i++) {
    if (toEnd && i === parts.length - 1) {
      return path.length - parts[i].length >= at && path.endsWith(parts[i]);
    }
    const found = path.indexOf(parts[i], at);
    if (found === -1) return false;
    at = found + parts[i].length;
  }
  return !toEnd || at === path.length;
}

/** Returns a check for whether `agent` may open a path on the site. */
export function readRobots(text: string, agent: string): (path: string) => boolean {
  const own: Rule[] = [];
  const everyone: Rule[] = [];
  let named = false;
  let agents: string[] = [];
  let inRules = false;

  for (const line of text.split(/\r\n|\r|\n/)) {
    const [, field, rawValue] = /^\s*([a-z-]+)\s*:([^#]*)/i.exec(line) ?? [];
    if (!field) continue;
    const value = rawValue.trim();
    const key = field.toLowerCase();
    if (key === "user-agent") {
      if (inRules) agents = [];
      inRules = false;
      agents.push(value.toLowerCase());
      if (value.toLowerCase() === agent) named = true;
    } else if (key === "allow" || key === "disallow") {
      inRules = true;
      if (!value) continue;
      const rule = { allow: key === "allow", path: value };
      if (agents.includes(agent) && own.length < MAX_RULES) own.push(rule);
      if (agents.includes("*") && everyone.length < MAX_RULES) everyone.push(rule);
    }
  }

  const rules = named ? own : everyone;
  return (path) => {
    let best: Rule | undefined;
    for (const rule of rules) {
      // The longest rule decides, and "allow" wins a tie.
      const longer = !best || rule.path.length > best.path.length;
      const tie = best && rule.path.length === best.path.length && rule.allow;
      if ((longer || tie) && matches(rule.path, path)) best = rule;
    }
    return best?.allow ?? true;
  };
}
