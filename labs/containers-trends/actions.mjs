import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const IDENTITY = ['-c', 'user.name=lab', '-c', 'user.email=lab@example.com', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', '-c', 'core.hooksPath=/dev/null'];
const git = (cwd, ...args) => execFileSync('git', [...IDENTITY, ...args], { cwd, encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'pipe'] }).trim();

const createRepo = (root, name) => {
  git(root, 'init', '-q', name);
  return join(root, name);
};

const publish = (repo, tag, action) => {
  writeFileSync(join(repo, 'action.json'), JSON.stringify(action));
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', action.runs);
  git(repo, 'tag', '-f', tag);
};

const parse = (uses) => {
  const [name, ref] = uses.split('@');
  return { name, ref };
};
const commitOf = (root, uses) => {
  const { name, ref } = parse(uses);
  return git(join(root, name), 'rev-parse', `${ref}^{commit}`);
};
const readAt = (root, uses, commit) => JSON.parse(git(join(root, parse(uses).name), 'show', `${commit}:action.json`));

// GitHub는 적힌 커밋이 기록된 태그나 브랜치에서 닿지 않으면 실행을 거부한다. git은 이때 오류로 끝난다.
const lockedCommit = (root, uses, commit) => {
  git(join(root, parse(uses).name), 'merge-base', '--is-ancestor', commit, parse(uses).ref);
  return commit;
};

// 실행할 때마다 태그가 가리키는 커밋을 찾는다. lock에 있으면 적어 둔 커밋을 쓴다.
export const resolve = (root, uses, lock = {}) => {
  const commit = lock[uses] ? lockedCommit(root, uses, lock[uses]) : commitOf(root, uses);
  const action = readAt(root, uses, commit);
  const nested = (action.uses ?? []).map((child) => resolve(root, child, lock));
  return Object.assign({ [parse(uses).name]: { uses, commit, runs: action.runs } }, ...nested);
};

export const createLock = (root, uses) =>
  Object.fromEntries(Object.values(resolve(root, uses)).map(({ uses: used, commit }) => [used, commit]));

export const withActions = (work) => {
  const root = mkdtempSync(join(tmpdir(), 'containers-trends-'));
  try {
    const deploy = createRepo(root, 'deploy-action');
    const setup = createRepo(root, 'setup-tool');
    publish(setup, 'v1', { runs: 'reviewed' });
    publish(deploy, 'v3', { runs: 'reviewed', uses: ['setup-tool@v1'] });
    const moveTags = () => {
      publish(setup, 'v1', { runs: 'changed' });
      publish(deploy, 'v3', { runs: 'changed', uses: ['setup-tool@v1'] });
    };
    const moveToUnrelated = () => {
      git(deploy, 'checkout', '-q', '--orphan', 'unrelated');
      publish(deploy, 'v3', { runs: 'changed', uses: ['setup-tool@v1'] });
    };
    return work({ root, moveTags, moveToUnrelated });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
};

const runsOf = (resolved) => ({ direct: resolved['deploy-action'].runs, nested: resolved['setup-tool'].runs });

export const compareAfterMove = () =>
  withActions(({ root, moveTags }) => {
    const byTag = 'deploy-action@v3';
    const byCommit = `deploy-action@${commitOf(root, byTag)}`;
    const lock = createLock(root, byTag);
    moveTags();
    return {
      tag: runsOf(resolve(root, byTag)),
      commit: runsOf(resolve(root, byCommit)),
      lock: runsOf(resolve(root, byTag, lock)),
    };
  });

export const runAfterUnrelatedMove = () =>
  withActions(({ root, moveToUnrelated }) => {
    const lock = createLock(root, 'deploy-action@v3');
    moveToUnrelated();
    return resolve(root, 'deploy-action@v3', lock);
  });
