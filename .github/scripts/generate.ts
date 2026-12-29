import fs from 'fs';
import path from 'path';

const USERNAME = process.env.GITHUB_USERNAME || 'hsahrasrhmiat';
const TOKEN = process.env.GITHUB_TOKEN;

if (!TOKEN) {
  throw new Error('GITHUB_TOKEN is required');
}

const escapeXml = (str: string) =>
  str.replace(/[<>&'"]/g, (c) =>
    ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c] || c)
  );

async function fetchGitHubData() {
  const query = `
    query($username: String!) {
      user(login: $username) {
        name
        login
        contributionsCollection {
          totalCommitContributions
          totalPullRequestContributions
          totalIssueContributions
          contributionCalendar {
            totalContributions
            weeks {
              contributionDays {
                date
                contributionCount
                color
              }
            }
          }
        }
        repositories(first: 100, ownerAffiliations: OWNER, isFork: false, orderBy: { field: STARGAZERS, direction: DESC }) {
          nodes {
            stargazerCount
          }
        }
      }
    }
  `;

  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ query, variables: { username: USERNAME } }),
  });

  const json = await res.json();
  if (json.errors || !json.data?.user) {
    throw new Error(json.errors?.[0]?.message || 'Failed to fetch GitHub user');
  }

  const user = json.data.user;
  const totalStars = user.repositories.nodes.reduce(
    (sum: number, repo: { stargazerCount: number }) => sum + repo.stargazerCount,
    0
  );

  return {
    name: user.name || user.login,
    login: user.login,
    totalStars,
    totalCommits: user.contributionsCollection.totalCommitContributions,
    totalPRs: user.contributionsCollection.totalPullRequestContributions,
    totalIssues: user.contributionsCollection.totalIssueContributions,
    totalContributions: user.contributionsCollection.contributionCalendar.totalContributions,
    weeks: user.contributionsCollection.contributionCalendar.weeks,
  };
}

function buildStatsSvg(data: Awaited<ReturnType<typeof fetchGitHubData>>) {
  return `
<svg width="450" height="190" viewBox="0 0 450 190" fill="none" xmlns="http://www.w3.org/2000/svg">
  <style>
    .title { font: 600 18px 'Segoe UI', Ubuntu, Sans-Serif; fill: #58a6ff; }
    .label { font: 500 14px 'Segoe UI', Ubuntu, Sans-Serif; fill: #c9d1d9; }
    .value { font: 700 14px 'Segoe UI', Ubuntu, Sans-Serif; fill: #58a6ff; }
  </style>
  <rect x="0.5" y="0.5" width="449" height="189" rx="8" fill="#0d1117" stroke="#30363d" />
  <text x="25" y="38" class="title">${escapeXml(data.name)}'s GitHub Stats</text>
  <g transform="translate(25, 72)">
    <text x="0" y="0" class="label">Total Stars:</text>
    <text x="200" y="0" class="value">${data.totalStars}</text>
    <text x="0" y="28" class="label">Total Commits:</text>
    <text x="200" y="28" class="value">${data.totalCommits}</text>
    <text x="0" y="56" class="label">Pull Requests:</text>
    <text x="200" y="56" class="value">${data.totalPRs}</text>
    <text x="0" y="84" class="label">Issues:</text>
    <text x="200" y="84" class="value">${data.totalIssues}</text>
  </g>
</svg>`.trim();
}

function buildGraphSvg(data: Awaited<ReturnType<typeof fetchGitHubData>>) {
  const cellSize = 11;
  const gap = 3;
  const offsetX = 25;
  const offsetY = 55;

  const rects: string[] = [];
  data.weeks.forEach((week: any, wIdx: number) => {
    week.contributionDays.forEach((day: any, dIdx: number) => {
      const x = offsetX + wIdx * (cellSize + gap);
      const y = offsetY + dIdx * (cellSize + gap);
      const fill = day.color === '#ebedf0' ? '#161b22' : day.color;
      rects.push(
        `<rect x="${x}" y="${y}" width="${cellSize}" height="${cellSize}" rx="2" fill="${fill}" />`
      );
    });
  });

  const width = offsetX * 2 + data.weeks.length * (cellSize + gap);
  const height = offsetY + 7 * (cellSize + gap) + 20;

  return `
<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" fill="none" xmlns="http://www.w3.org/2000/svg">
  <style>
    .title { font: 600 16px 'Segoe UI', Ubuntu, Sans-Serif; fill: #58a6ff; }
    .sub { font: 400 13px 'Segoe UI', Ubuntu, Sans-Serif; fill: #c9d1d9; }
  </style>
  <rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="8" fill="#0d1117" stroke="#30363d" />
  <text x="${offsetX}" y="32" class="title">${data.totalContributions} Contributions in the Last Year</text>
  <text x="${width - offsetX}" y="32" text-anchor="end" class="sub">@${data.login}</text>
  ${rects.join('\n  ')}
</svg>`.trim();
}

async function main() {
  const data = await fetchGitHubData();
  const outDir = path.join(process.cwd(), 'assets');
  fs.mkdirSync(outDir, { recursive: true });

  fs.writeFileSync(path.join(outDir, 'stats.svg'), buildStatsSvg(data));
  fs.writeFileSync(path.join(outDir, 'graph.svg'), buildGraphSvg(data));
  console.log('SVGs generated successfully.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
