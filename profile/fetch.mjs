// Fetch real public GitHub numbers for the profile cards.
// Uses the GitHub GraphQL API with GITHUB_TOKEN (the built-in Actions token
// is enough). With no token, prints a message and exits cleanly so local
// renders fall back to clearly-labelled sample data.
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(await readFile(join(here, "config.json"), "utf8"));
const token = process.env.PROFILE_TOKEN || process.env.GITHUB_TOKEN;

if (!token) {
  console.log(
    "fetch.mjs: no GITHUB_TOKEN set, skipping fetch. " +
      "Cards will render with labelled sample data until real data is fetched."
  );
  process.exit(0);
}

const query = `
  query ($login: String!) {
    user(login: $login) {
      followers { totalCount }
      repositories(first: 100, ownerAffiliations: OWNER, isFork: false) {
        totalCount
        nodes {
          stargazerCount
          languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
            edges { size node { name } }
          }
        }
      }
      contributionsCollection {
        totalCommitContributions
        totalPullRequestContributions
        totalIssueContributions
        contributionCalendar {
          totalContributions
          weeks {
            contributionDays { date contributionCount }
          }
        }
      }
    }
  }`;

const res = await fetch("https://api.github.com/graphql", {
  method: "POST",
  headers: {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
    "User-Agent": "vipirates-profile-cards",
  },
  body: JSON.stringify({ query, variables: { login: config.username } }),
});

if (!res.ok) {
  console.error(`fetch.mjs: GitHub GraphQL request failed (${res.status}). Keeping any existing data file.`);
  process.exit(0);
}

const payload = await res.json();
const user = payload?.data?.user;
if (!user) {
  console.error("fetch.mjs: no user data in GraphQL response. Keeping any existing data file.");
  console.error(JSON.stringify(payload?.errors ?? payload).slice(0, 500));
  process.exit(0);
}

const languageSizes = new Map();
let stars = 0;
for (const repo of user.repositories.nodes ?? []) {
  stars += repo.stargazerCount ?? 0;
  for (const edge of repo.languages?.edges ?? []) {
    const name = edge.node.name;
    languageSizes.set(name, (languageSizes.get(name) ?? 0) + edge.size);
  }
}
const totalLanguageSize = [...languageSizes.values()].reduce((a, b) => a + b, 0);
const languages = [...languageSizes.entries()]
  .map(([name, size]) => ({
    name,
    percent: totalLanguageSize ? Math.round((size / totalLanguageSize) * 1000) / 10 : 0,
  }))
  .sort((a, b) => b.percent - a.percent)
  .slice(0, 6);

const calendar = user.contributionsCollection.contributionCalendar;
const data = {
  fetchedAt: new Date().toISOString(),
  username: config.username,
  followers: user.followers.totalCount,
  repos: user.repositories.totalCount,
  stars,
  // Contribution totals cover the last year (GitHub's contributionsCollection window).
  commits: user.contributionsCollection.totalCommitContributions,
  pullRequests: user.contributionsCollection.totalPullRequestContributions,
  issues: user.contributionsCollection.totalIssueContributions,
  totalContributions: calendar.totalContributions,
  languages,
  weeks: calendar.weeks.map((week) => ({
    days: week.contributionDays.map((d) => ({ date: d.date, count: d.contributionCount })),
  })),
};

await mkdir(join(here, "data"), { recursive: true });
await writeFile(join(here, "data", "github.json"), JSON.stringify(data, null, 2) + "\n");
console.log(
  `fetch.mjs: wrote profile/data/github.json for ${config.username} ` +
    `(${data.totalContributions} contributions, ${data.repos} repos, ${data.stars} stars).`
);
