import fs from 'fs';
import path from 'path';

const USERNAME = process.env.GITHUB_USERNAME || 'HsAhRaSrHmIaT';
const TOKEN = process.env.GITHUB_TOKEN;

if (!TOKEN) {
  throw new Error('GITHUB_TOKEN is required');
}

const escapeXml = (str: string) =>
  str.replace(/[<>&'"]/g, (c) =>
    ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c] || c)
  );

interface LanguageStat {
  name: string;
  color: string;
  size: number;
  percent: number;
}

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
              firstDay
              contributionDays {
                date
                contributionCount
              }
            }
          }
        }
        repositories(first: 100, ownerAffiliations: OWNER, isFork: false, orderBy: { field: STARGAZERS, direction: DESC }) {
          nodes {
            stargazerCount
            languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
              edges {
                size
                node {
                  name
                  color
                }
              }
            }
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

  // Aggregate language bytes across all non-fork repos
  const langMap = new Map<string, { color: string; size: number }>();
  for (const repo of user.repositories.nodes) {
    for (const edge of repo.languages.edges) {
      const name = edge.node.name;
      const color = edge.node.color || '#8b949e';
      const existing = langMap.get(name);
      if (existing) {
        existing.size += edge.size;
      } else {
        langMap.set(name, { color, size: edge.size });
      }
    }
  }

  const totalBytes = Array.from(langMap.values()).reduce((sum, l) => sum + l.size, 0) || 1;
  const topLanguages: LanguageStat[] = Array.from(langMap.entries())
    .map(([name, info]) => ({
      name,
      color: info.color,
      size: info.size,
      percent: (info.size / totalBytes) * 100,
    }))
    .sort((a, b) => b.size - a.size)
    .slice(0, 6);

  // Flatten weekly data for the XY line chart (last 30 days or full 52 weeks grouped by week)
  const weeklyPoints = user.contributionsCollection.contributionCalendar.weeks.map((week: any) => ({
    date: week.firstDay as string,
    count: week.contributionDays.reduce((s: number, d: any) => s + d.contributionCount, 0) as number,
  }));

  return {
    name: user.name || user.login,
    login: user.login,
    totalStars,
    totalCommits: user.contributionsCollection.totalCommitContributions,
    totalPRs: user.contributionsCollection.totalPullRequestContributions,
    totalIssues: user.contributionsCollection.totalIssueContributions,
    totalContributions: user.contributionsCollection.contributionCalendar.totalContributions,
    weeklyPoints,
    topLanguages,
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

function buildLanguagesSvg(data: Awaited<ReturnType<typeof fetchGitHubData>>) {
  const width = 450;
  const paddingX = 25;
  const barWidth = width - paddingX * 2;
  const barY = 58;
  const barHeight = 10;

  // Stacked horizontal progress bar
  let currentX = paddingX;
  const barSegments: string[] = [];
  data.topLanguages.forEach((lang) => {
    const segWidth = Math.max((lang.percent / 100) * barWidth, 2);
    barSegments.push(
      `<rect x="${currentX.toFixed(1)}" y="${barY}" width="${segWidth.toFixed(1)}" height="${barHeight}" fill="${lang.color}" />`
    );
    currentX += segWidth;
  });

  // 2-column legend
  const legendItems = data.topLanguages.map((lang, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const x = paddingX + col * 205;
    const y = 96 + row * 28;
    return `
      <circle cx="${x + 5}" cy="${y - 4}" r="5" fill="${lang.color}" />
      <text x="${x + 18}" y="${y}" class="lang">${escapeXml(lang.name)} <tspan class="pct">${lang.percent.toFixed(1)}%</tspan></text>
    `;
  });

  const rows = Math.ceil(data.topLanguages.length / 2);
  const height = 96 + rows * 28 + 16;

  return `
<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" fill="none" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <clipPath id="bar-clip">
      <rect x="${paddingX}" y="${barY}" width="${barWidth}" height="${barHeight}" rx="5" />
    </clipPath>
  </defs>
  <style>
    .title { font: 600 18px 'Segoe UI', Ubuntu, Sans-Serif; fill: #58a6ff; }
    .lang { font: 500 13px 'Segoe UI', Ubuntu, Sans-Serif; fill: #c9d1d9; }
    .pct { font: 400 12px 'Segoe UI', Ubuntu, Sans-Serif; fill: #8b949e; }
  </style>
  <rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="8" fill="#0d1117" stroke="#30363d" />
  <text x="${paddingX}" y="38" class="title">Top Languages</text>
  <g clip-path="url(#bar-clip)">
    ${barSegments.join('\n    ')}
  </g>
  ${legendItems.join('\n  ')}
</svg>`.trim();
}

function buildGraphSvg(data: Awaited<ReturnType<typeof fetchGitHubData>>) {
  const width = 820;
  const height = 280;
  const padLeft = 55;
  const padRight = 30;
  const padTop = 60;
  const padBottom = 45;

  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const points = data.weeklyPoints;
  const rawMax = Math.max(...points.map((p: { count: number }) => p.count), 4);
  const yMax = Math.ceil(rawMax / 4) * 4; // Clean multiple of 4 for Y-axis ticks

  const toX = (i: number) => padLeft + (i / Math.max(points.length - 1, 1)) * plotW;
  const toY = (val: number) => padTop + plotH - (val / yMax) * plotH;

  // Horizontal gridlines & Y-axis labels (5 steps: 0% to 100%)
  const gridLines: string[] = [];
  for (let i = 0; i <= 4; i++) {
    const val = (yMax / 4) * i;
    const y = toY(val);
    gridLines.push(
      `<line x1="${padLeft}" y1="${y.toFixed(1)}" x2="${width - padRight}" y2="${y.toFixed(1)}" stroke="#21262d" stroke-dasharray="3,3" />`,
      `<text x="${padLeft - 10}" y="${(y + 4).toFixed(1)}" text-anchor="end" class="axis">${Math.round(val)}</text>`
    );
  }

  // X-axis month labels
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const xLabels: string[] = [];
  let lastMonth = -1;
  points.forEach((p: { date: string }, i: number) => {
    const d = new Date(p.date + 'T00:00:00Z');
    const m = d.getUTCMonth();
    if (m !== lastMonth) {
      lastMonth = m;
      // Avoid crowding the very end
      if (i < points.length - 2) {
        xLabels.push(
          `<text x="${toX(i).toFixed(1)}" y="${height - 16}" text-anchor="middle" class="axis">${monthNames[m]}</text>`
        );
      }
    }
  });

  // Polyline & Area fill coordinates
  const coords = points.map((p: { count: number }, i: number) => ({
    x: toX(i),
    y: toY(p.count),
  }));

  const linePath = coords
    .map((c: { x: number; y: number }, i: number) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
    .join(' ');

  const areaPath =
    `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} ` +
    `L ${coords[0].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} Z`;

  const dots = coords
    .map((c: { x: number; y: number }) => `<circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="2.5" fill="#58a6ff" />`)
    .join('\n  ');

  return `
<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" fill="none" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="area-grad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#58a6ff" stop-opacity="0.35" />
      <stop offset="100%" stop-color="#58a6ff" stop-opacity="0.0" />
    </linearGradient>
  </defs>
  <style>
    .title { font: 600 18px 'Segoe UI', Ubuntu, Sans-Serif; fill: #58a6ff; }
    .sub { font: 400 13px 'Segoe UI', Ubuntu, Sans-Serif; fill: #8b949e; }
    .axis { font: 400 11px 'Segoe UI', Ubuntu, Sans-Serif; fill: #8b949e; }
  </style>
  <rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="8" fill="#0d1117" stroke="#30363d" />
  <text x="25" y="34" class="title">${escapeXml(data.name)}'s Contribution Activity</text>
  <text x="${width - 25}" y="34" text-anchor="end" class="sub">${data.totalContributions} contributions in the last year</text>

  <!-- Axes & Grid -->
  ${gridLines.join('\n  ')}
  <line x1="${padLeft}" y1="${padTop}" x2="${padLeft}" y2="${padTop + plotH}" stroke="#30363d" />
  <line x1="${padLeft}" y1="${padTop + plotH}" x2="${width - padRight}" y2="${padTop + plotH}" stroke="#30363d" />
  ${xLabels.join('\n  ')}

  <!-- Area & Line -->
  <path d="${areaPath}" fill="url(#area-grad)" />
  <path d="${linePath}" fill="none" stroke="#58a6ff" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />
  ${dots}
</svg>`.trim();
}

async function main() {
  const data = await fetchGitHubData();
  const outDir = path.join(process.cwd(), 'assets');
  fs.mkdirSync(outDir, { recursive: true });

  fs.writeFileSync(path.join(outDir, 'stats.svg'), buildStatsSvg(data));
  fs.writeFileSync(path.join(outDir, 'languages.svg'), buildLanguagesSvg(data));
  fs.writeFileSync(path.join(outDir, 'graph.svg'), buildGraphSvg(data));
  console.log('SVGs generated successfully.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
