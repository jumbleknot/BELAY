// check_setup (data-model.md Setup check result; spec FR-028; research R4, R7). It REPORTS whether a
// repository can take proposals; it creates nothing. Labels and the form are fixed in Claude Code in
// that repository, by its own backlog tooling, so the server keeps no label-writing verb (FR-002).
//
// The master form and labels are read from ../contract/, relative to this module, so the packed
// extension carries the very copy it compares against.
import { readFileSync } from 'node:fs';
import { loadLabels, BOT_MANAGED_LABEL } from './labels.mjs';
import { fingerprint, loadContractFiles } from './contract-files.mjs';

/** Where every target repository keeps its copy of the master form. External contract. */
export const FORM_PATH = '.forgejo/issue_template/proposal.yaml';
const FORM_FILE_NAME = 'proposal.yaml';

export const FIX_HINT = 'Fix this in Claude Code in that repository: run its label setup to create the missing labels, '
  + `and commit a byte-identical copy of the master proposal form at ${FORM_PATH} on its default branch.`;

/** Spec Kit's git extension configuration: a non-empty branch_template or branch_prefix gives its numbering a scope. */
export const GIT_CONFIG_PATH = '.specify/extensions/git/git-config.yml';
const FEATURE_JSON_PATH = '.specify/feature.json';
const BRANCH_PAGES = 10;

/** True when the YAML sets a non-empty branch_template or branch_prefix (a line-level read: these are flat scalars). */
export function hasBranchScope(yaml) {
  for (const line of String(yaml ?? '').split(/\r?\n/)) {
    const m = /^(branch_template|branch_prefix)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const v = m[2].replace(/\s+#.*$/, '').trim().replace(/^(['"])(.*)\1$/, '$2').trim();
    if (v) return true;
  }
  return false;
}

/**
 * True when the YAML declares `pdlc_numbering_patched: true` (feature 023, backlog item #124): the repository patched
 * Spec Kit's create-new-feature-branch scripts so its numbering ignores `/`-named branches, as MCM did in its feature
 * 108. The key lives beside the numbering settings, so a Spec Kit reinstall that overwrites the patched scripts also
 * overwrites the declaration, and the warning comes back when it should.
 */
export function declaresNumberingPatch(yaml) {
  for (const line of String(yaml ?? '').split(/\r?\n/)) {
    const m = /^pdlc_numbering_patched\s*:\s*(.*)$/.exec(line);
    if (m) return m[1].replace(/\s+#.*$/, '').trim().replace(/^(['"])(.*)\1$/, '$2').trim().toLowerCase() === 'true';
  }
  return false;
}

/**
 * A branch Spec Kit's sequential numbering misreads when it has no scope: a `/` in the name and a last segment starting
 * with a feature number (its timestamp form excepted, which the script skips). Spec Kit keeps only the last segment,
 * so `chore/1129-security-cadence` reads as feature 1129 (#116 item 1). The server cannot import scripts/, so this is
 * its own three-line copy of the rule.
 */
export const misnumbers = (name) => {
  const s = String(name);
  if (!s.includes('/')) return false;
  const seg = s.split('/').pop();
  return /^\d{3,}-/.test(seg) && !/^\d{7,8}-\d{6}/.test(seg);
};

const readContract = (name) => readFileSync(new URL(`../contract/${name}`, import.meta.url), 'utf8');
const lf = (s) => s.replace(/\r\n/g, '\n');

/**
 * @param {{forge: ReturnType<import('./forge-client.mjs').createForgeClient>,
 *          allowlist: ReturnType<import('./repo-allowlist.mjs').createRepoAllowlist>, config: {owner: string},
 *          masterForm?: string, masterLabels?: Array<{name: string}>}} deps
 */
export function createSetupCheck({ forge, allowlist, config, masterForm = readContract('proposal.yaml'), masterLabels = JSON.parse(readContract('proposal-labels.json')), contractFiles = loadContractFiles() }) {
  // status/bot-managed is only guarded against; a repository without the bot has nothing to guard.
  const required = masterLabels.map((l) => l.name).filter((n) => n !== BOT_MANAGED_LABEL);

  return {
    async check({ repo: repoArg }) {
      const repo = await allowlist.resolve(repoArg);
      const path = `/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(repo.name)}`;
      const labels = await loadLabels(forge, path);
      const missing_labels = required.filter((n) => !labels.has(n));

      let form;
      const text = await forge.raw(`${path}/raw/${FORM_PATH}`, { query: { ref: repo.default_branch }, capability: 'read repository files' });
      if (text === null) form = 'missing';
      else {
        const templates = (await forge.get(`${path}/issue_templates`, { capability: 'read issue templates' })) ?? [];
        // The forge skips a malformed form silently, so presence alone proves nothing (R7). Measured
        // 2026-11-25: `file_name` is the full repository path; a bare name is accepted for older builds.
        if (!templates.some((t) => t?.file_name === FORM_PATH || t?.file_name === FORM_FILE_NAME)) form = 'not_in_effect';
        else form = lf(text) === lf(masterForm) ? 'ok' : 'out_of_step';
      }

      const ok = missing_labels.length === 0 && form === 'ok';
      // Feature 016 (R6): report-only. The pdlc token's write:repository is bounded by the server's push guard and by
      // branch protection on the default branch; an owner's token can read it (measured, T005: HTTP 200), others get
      // 403, which is `unknown`, never false. It never changes `ok`.
      let default_branch_protected = 'unknown';
      try {
        const rules = await forge.get(`${path}/branch_protections`, { capability: 'read branch protection' });
        if (Array.isArray(rules)) default_branch_protected = rules.some((r) => r?.branch_name === repo.default_branch || r?.rule_name === repo.default_branch);
      } catch { /* 403 or 404: unknown */ }
      // Feature 020 (research R4): report-only warnings. They never change ok: the repository can take proposals.
      const warnings = [];
      const ref = { query: { ref: repo.default_branch }, capability: 'read repository files' };
      if (await forge.raw(`${path}/raw/${FEATURE_JSON_PATH}`, ref) !== null) {
        warnings.push({ code: 'feature_json_tracked', message: `${FEATURE_JSON_PATH} is committed on ${repo.default_branch}. Spec Kit treats it as local state, so every branch cut from ${repo.default_branch} points planning at the spec it names. Untrack it in Claude Code in that repository: git rm --cached ${FEATURE_JSON_PATH}, and add it to .specify/.gitignore.` });
      }
      const gitConfig = await forge.raw(`${path}/raw/${GIT_CONFIG_PATH}`, ref);
      if (!hasBranchScope(gitConfig) && !declaresNumberingPatch(gitConfig)) {
        try {
          const { items, truncated } = await forge.getAll(`${path}/branches`, { capability: 'list branches', maxPages: BRANCH_PAGES });
          const bad = items.map((b) => b?.name).filter((n) => typeof n === 'string' && misnumbers(n));
          if (bad.length) {
            const shown = bad.slice(0, 5).join(', ');
            warnings.push({ code: 'numbered_branches_unscoped', message: `${bad.length} branch${bad.length === 1 ? '' : 'es'} (${shown}${bad.length > 5 ? ', …' : ''}) ${bad.length === 1 ? 'has' : 'have'} a / and a last part starting with a number, and ${GIT_CONFIG_PATH} sets no branch_template or branch_prefix. Spec Kit numbers a new spec from the last part, so a spec started from Claude Desktop may get the wrong number. Rename those branches, or set a branch_prefix for feature branches. If the repository patched Spec Kit's create-new-feature-branch scripts to skip such branches, declare it with pdlc_numbering_patched: true in ${GIT_CONFIG_PATH}.${truncated ? ' (Only the first branches were checked.)' : ''}` });
          }
        } catch {
          warnings.push({ code: 'branches_unchecked', message: 'The branch names could not be listed, so they were not checked for names that Spec Kit would misnumber.' });
        }
      }
      // Feature 022: the contract files an adopter copies byte for byte, compared with contract/library-files.json.
      // Report-only, like the warnings above: a repository can take proposals without them.
      const contract_files = { in_step: [], missing: [], out_of_step: [], unchecked: [] };
      const states = await Promise.all(contractFiles.files.map(async ({ path: p, sha256 }) => {
        try {
          const copy = await forge.raw(`${path}/raw/${p}`, ref);
          return [p, copy === null ? 'missing' : fingerprint(copy) === sha256 ? 'in_step' : 'out_of_step'];
        } catch { return [p, 'unchecked']; }
      }));
      for (const [p, state] of states) contract_files[state].push(p);
      const behind = [['out of step', contract_files.out_of_step], ['missing', contract_files.missing], ['not checked (the read was refused)', contract_files.unchecked]].filter(([, l]) => l.length);
      if (behind.length) {
        warnings.push({ code: 'contract_files_out_of_step', message: `Some proposal-contract files are not in step with BELAY: ${behind.map(([k, l]) => `${k}: ${l.join(', ')}`).join('; ')}. In Claude Code in that repository, copy BELAY's current file to the same path for each (BELAY lists them in mcp-servers/pdlc/contract/library-files.json).` });
      }
      return { repo: repo.name, ok, default_branch: repo.default_branch, missing_labels, form, fix_hint: ok ? null : FIX_HINT, default_branch_protected, warnings, contract_files };
    },
  };
}
