import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const login = process.env.GITHUB_REPOSITORY_OWNER || 'LiHang941';
const author = execFileSync('gh', ['api', 'users/' + login, '--jq', '.node_id'], { encoding: 'utf8' }).trim();
const query = `query($login: String!, $author: ID!, $cursor: String) {
  user(login: $login) {
    followers { totalCount }
    contributionsCollection {
      contributionCalendar {
        totalContributions
        weeks { contributionDays { date contributionCount weekday } }
      }
    }
    repositories(first: 50, after: $cursor, ownerAffiliations: OWNER, privacy: PUBLIC, isFork: false) {
      pageInfo { hasNextPage endCursor }
      nodes {
        stargazerCount
        forkCount
        defaultBranchRef {
          target {
            ... on Commit {
              history(first: 50, author: {id: $author}) { nodes { committedDate } }
            }
          }
        }
        languages(first: 20, orderBy: {field: SIZE, direction: DESC}) {
          edges { size node { name color } }
        }
      }
    }
  }
}`;

const repos = [];
let cursor, user;
do {
  const args = ['api', 'graphql', '-f', 'query=' + query, '-f', 'login=' + login, '-f', 'author=' + author];
  if (cursor) args.push('-f', 'cursor=' + cursor);
  let response;
  try {
    response = JSON.parse(execFileSync('gh', args, { encoding: 'utf8' }));
  } catch (error) {
    const errors = error.stdout?.startsWith('{') && JSON.parse(error.stdout).errors;
    if (!errors) throw error;
    throw new Error([...new Set(errors.map(e => e.path?.at(-1) + ': ' + e.message))].join(', '));
  }
  if (response.errors) throw new Error(JSON.stringify(response.errors));
  user = response.data.user;
  const { nodes, pageInfo } = user.repositories;
  repos.push(...nodes);
  cursor = pageInfo.hasNextPage ? pageInfo.endCursor : null;
} while (cursor);

const calendar = user.contributionsCollection.contributionCalendar;
const days = calendar.weeks.flatMap(w => w.contributionDays);
if (!days.length || !repos.length) throw new Error('Incomplete GitHub data');
const asOf = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const text = (x, y, str, size = 15, attrs = '') =>
  `<text x="${x}" y="${y}" font-size="${size}" ${attrs}>${escape(str)}</text>`;
const card = (title, content) => `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="464" viewBox="0 0 480 464" role="img">
<title>${escape(title)}</title>
<style>
  text { font-family: -apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif; fill: #e8f4fb }
  .sub { fill: #aac5d7 }
  .accent { fill: #75e6ce; font-weight: bold }
</style>
<rect width="480" height="464" rx="15" fill="#0b2037"/>
${text(24, 37, title, 20, 'font-weight="bold"')}
${content.join('\n')}
${text(456, 443, asOf, 13, 'class="sub" text-anchor="end"')}
</svg>\n`;

const sum = field => repos.reduce((n, repo) => n + repo[field], 0);
const stats = [
  [repos.length, 'Repos'], [sum('stargazerCount'), 'Stars'],
  [sum('forkCount'), 'Forks'], [user.followers.totalCount, 'Followers'],
];
const overview = stats.flatMap(([value, label], i) => [
  text(24 + 110 * i, 83, value, 27, 'class="accent"'),
  text(24 + 110 * i, 105, label, 15, 'class="sub"'),
]);
overview.push(text(24, 147, calendar.totalContributions + ' contributions in the last year', 16));
const colors = ['#213e55', '#206568', '#299889', '#50cbad', '#a5f7cf'];
const peak = Math.max(0, ...days.map(d => d.contributionCount));
calendar.weeks.forEach(({ contributionDays }, i) => {
  for (const { date, contributionCount: n, weekday } of contributionDays) {
    const level = Math.ceil(4 * Math.sqrt(n / (peak || 1)));
    overview.push(`<rect x="${24 + i * 8}" y="${165 + weekday * 10}" width="6.5" height="8" rx="1.5" fill="${colors[level]}"><title>${date} · ${n}</title></rect>`);
  }
});
overview.push(text(24, 443, 'Public repos · excluding forks', 13, 'class="sub"'));

const languages = new Map();
let bytes = 0;
for (const repo of repos) {
  for (const { size, node } of repo.languages.edges) {
    bytes += size;
    const entry = languages.get(node.name) || { ...node, size: 0 };
    entry.size += size;
    languages.set(node.name, entry);
  }
}
if (!bytes) throw new Error('No language data returned');
const ranked = [...languages.values()].sort((a, b) => b.size - a.size);
const breakdown = [];
for (const [i, { name, size, color }] of ranked.slice(0, 6).entries()) {
  const y = 72 + i * 31;
  const share = size / bytes;
  const fill = /^#[0-9a-f]{6}$/i.test(color) ? color : '#75e6ce';
  breakdown.push(
    text(24, y, name),
    `<rect x="157" y="${y - 10}" width="220" height="9" rx="4" fill="#213e55"/>`,
    `<rect x="157" y="${y - 10}" width="${Math.max(2, 220 * share).toFixed(1)}" height="9" rx="4" fill="${fill}"/>`,
    text(456, y, (share * 100).toFixed(1) + '%', 15, 'text-anchor="end"'),
  );
}
breakdown.push(text(24, 443, 'By code size · UTC+8 activity', 13, 'class="sub"'));
// Use a fixed local day boundary so a same-day rerun produces identical charts.
const year = Number(asOf.slice(0, 4));
const zone = 8 * 3600000;
function bars(target, counts, labels) {
  const max = Math.max(...counts, 1);
  const step = 432 / counts.length;
  counts.forEach((n, i) => {
    const x = 24 + i * step;
    const height = Math.round(60 * n / max);
    target.push(`<rect x="${x}" y="${365 - height}" width="${step - 4}" height="${height || 2}" rx="2" fill="${n ? '#75e6ce' : '#36526b'}"/>`);
    if (n) target.push(text(x + step / 2 - 2, 360 - height, n, 11, 'text-anchor="middle"'));
  });
  for (const [i, label] of labels) target.push(text(24 + step * i, 387, label, 13, 'class="sub"'));
}


const hours = Array(24).fill(0);
for (const repo of repos) {
  for (const { committedDate } of repo.defaultBranchRef?.target?.history?.nodes ?? []) {
    hours[new Date(Date.parse(committedDate) + zone).getUTCHours()]++;
  }
}
const total = items => items.reduce((a, b) => a + b, 0);
const activeDays = days.filter(day => day.contributionCount > 0).length;
// Keep the last observed total for each year. Older snapshots come from the
// corresponding metrics.svg commits. A missing observation is not zero stars.
const historyPath = '.github/star-history.json';
const history = JSON.parse(readFileSync(historyPath, 'utf8'));
history[year] = { date: asOf, stars: sum('stargazerCount') };
const years = Array.from({ length: 6 }, (_, i) => year - 5 + i);
const counts = years.map(y => history[y]?.stars ?? 0);
overview.push(text(24, 274, 'Total stars · latest snapshot by year', 16, 'font-weight="bold"'));
bars(overview, counts, years.map((y, i) => [i + 0.25, y]));
years.forEach((y, i) => {
  if (!history[y]) overview.push(text(58 + i * 72, 350, 'N/A', 12, 'class="sub" text-anchor="middle"'));
});
writeFileSync(historyPath, JSON.stringify(history, null, 2) + '\n');
overview.push(text(24, 413, `${activeDays} active days  ·  ${peak} contributions on the busiest day`, 14));
breakdown.push(text(24, 274, `Commit hours · ${total(hours)} commits`, 16, 'font-weight="bold"'));
bars(breakdown, hours, [[0, '00'], [6, '06'], [12, '12'], [18, '18'], [23, '23']]);
breakdown.push(text(24, 413, `Up to 50 commits by ${login} per default branch`, 14));
writeFileSync('metrics.svg', card('GitHub activity', overview));
writeFileSync('metrics.additional.svg', card('Top languages', breakdown));
