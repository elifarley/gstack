import { describe, test, expect } from 'bun:test';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

const ROOT = path.resolve(import.meta.dir, '..');

// Why this test exists:
// gstack skill templates write the canonical Claude install path
// `~/.claude/skills/gstack/...`. That literal only resolves when Claude Code
// reads config from the default `~/.claude`. Users who set CLAUDE_CONFIG_DIR
// (one config dir per model/provider) install skills under
// `$CLAUDE_CONFIG_DIR/skills/gstack`, so `~/.claude/skills/gstack` does not
// exist. A bash block that does `source ~/.claude/skills/gstack/bin/...` then
// silently fails to load; the codex-probe helpers go undefined and /autoplan
// reports a false `[codex-unavailable: auth missing]` on every run.
//
// The generator (scripts/gen-skill-docs.ts → portabilizeClaudeConfigDir) rewrites
// the Claude base to `${CLAUDE_CONFIG_DIR:-$HOME/.claude}/skills/gstack` — a
// self-contained shell expansion (no pre-set variable, because each SKILL.md
// bash block runs in its own shell). These tests pin that invariant so a future
// template or generator change can't silently reintroduce the hardcoded path.
//
// Note: this checks NORMAL generation (the on-disk skills). The --out-dir dev
// render intentionally keeps literal ~/.claude bin paths; that path is covered
// by gen-skill-docs-out-dir.test.ts, and portabilizeClaudeConfigDir is gated on
// !OUT_DIR so the two never collide.

const EXCLUDED = new Set([
  'node_modules', 'test', 'docs', 'contrib', 'openclaw',
  '.git', '.agents', '.kiro', '.factory', '.codex', '.opencode',
  '.cursor', '.slate', '.windsurf', '.hermes', '.gbrain',
]);

function claudeSkillDocs(): string[] {
  const out: string[] = [];
  if (fs.existsSync(path.join(ROOT, 'SKILL.md'))) out.push(path.join(ROOT, 'SKILL.md'));
  for (const entry of fs.readdirSync(ROOT, { withFileTypes: true })) {
    if (!entry.isDirectory() || EXCLUDED.has(entry.name) || entry.name.startsWith('.')) continue;
    const skillMd = path.join(ROOT, entry.name, 'SKILL.md');
    if (fs.existsSync(skillMd)) out.push(skillMd);
    const secDir = path.join(ROOT, entry.name, 'sections');
    if (fs.existsSync(secDir)) {
      for (const f of fs.readdirSync(secDir)) {
        if (f.endsWith('.md')) out.push(path.join(secDir, f));
      }
    }
  }
  return out;
}

describe('CLAUDE_CONFIG_DIR portability of the gstack install path', () => {
  const docs = claudeSkillDocs();

  test('discovers generated Claude skill docs (guard against an empty sweep)', () => {
    expect(docs.length).toBeGreaterThan(10);
  });

  test('no generated Claude skill hardcodes the home-prefixed gstack install path', () => {
    // Bare relative ".claude/skills/gstack" (vendored-copy detection) is allowed.
    // A HOME-anchored literal is the regression — it breaks under CLAUDE_CONFIG_DIR.
    const offenders: string[] = [];
    for (const f of docs) {
      const c = fs.readFileSync(f, 'utf-8');
      if (
        c.includes('~/.claude/skills/gstack') ||
        c.includes('$HOME/.claude/skills/gstack') ||
        c.includes('${HOME}/.claude/skills/gstack')
      ) {
        offenders.push(path.relative(ROOT, f));
      }
    }
    expect(offenders).toEqual([]);
  });

  test('the codex preflight (the original breakage) is emitted in CLAUDE_CONFIG_DIR form', () => {
    const expected = 'source ${CLAUDE_CONFIG_DIR:-$HOME/.claude}/skills/gstack/bin/gstack-codex-probe';
    for (const skill of ['autoplan', 'codex']) {
      const c = fs.readFileSync(path.join(ROOT, skill, 'SKILL.md'), 'utf-8');
      expect(c).toContain(expected);
    }
  });

  // Behavioral parity: the emitted expansion must resolve exactly to the old
  // hardcoded path when CLAUDE_CONFIG_DIR is unset (zero regression for the
  // default install), and to the override dir when it is set.
  const resolveForm = (env: Record<string, string>) =>
    execFileSync('bash', ['-c', 'echo "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/skills/gstack"'], {
      env, // deliberately NOT spreading process.env, so the runner's own
            // CLAUDE_CONFIG_DIR can't leak into the unset case
      encoding: 'utf-8',
    }).trim();

  test('unset CLAUDE_CONFIG_DIR → byte-identical to the legacy ~/.claude path', () => {
    expect(resolveForm({ HOME: '/h', PATH: process.env.PATH ?? '/usr/bin:/bin' }))
      .toBe('/h/.claude/skills/gstack');
  });

  test('set CLAUDE_CONFIG_DIR → resolves under the per-provider config dir', () => {
    expect(resolveForm({ HOME: '/h', CLAUDE_CONFIG_DIR: '/h/.claude/claude-glm', PATH: process.env.PATH ?? '/usr/bin:/bin' }))
      .toBe('/h/.claude/claude-glm/skills/gstack');
  });
});
