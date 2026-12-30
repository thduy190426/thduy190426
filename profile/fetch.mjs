import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const CONFIG_PATH = resolve(ROOT, 'profile', 'config.json');
const OUTPUT_PATH = resolve(ROOT, 'profile', 'data', 'github.json');
const GRAPHQL_ENDPOINT = 'https://api.github.com/graphql';

const PROFILE_QUERY = `
query ProfileOverview($login: String!, $from: DateTime!, $to: DateTime!) {
  user(login: $login) {
    login
    followers {
      totalCount
    }
    following {
      totalCount
    }
    pullRequests(states: [OPEN, CLOSED, MERGED]) {
      totalCount
    }
    issues(states: [OPEN, CLOSED]) {
      totalCount
    }
    repositories(ownerAffiliations: OWNER, isFork: false, privacy: PUBLIC) {
      totalCount
    }
    contributionsCollection(from: $from, to: $to) {
      totalCommitContributions
      restrictedContributionsCount
      totalPullRequestContributions
      totalIssueContributions
      totalPullRequestReviewContributions
      totalRepositoryContributions
      contributionCalendar {
        totalContributions
        weeks {
          contributionDays {
            date
            contributionCount
            contributionLevel
          }
        }
      }
    }
  }
}
`;

const REPOS_QUERY = `
query UserRepos($login: String!, $cursor: String) {
  user(login: $login) {
    repositories(
      first: 100
      after: $cursor
      ownerAffiliations: OWNER
      isFork: false
      privacy: PUBLIC
      orderBy: { field: UPDATED_AT, direction: DESC }
    ) {
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        name
        stargazerCount
        forkCount
        pushedAt
        primaryLanguage {
          name
        }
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

async function graphqlRequest(token, userAgent, query, variables, attempt = 0) {
  let response;
  try {
    response = await fetch(GRAPHQL_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `bearer ${token}`,
        'Content-Type': 'application/json',
        'User-Agent': userAgent,
      },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(20000),
    });
  } catch (err) {
    if (attempt < 1) {
      await new Promise((r) => setTimeout(r, 2000));
      return graphqlRequest(token, userAgent, query, variables, attempt + 1);
    }
    throw err;
  }

  if ((response.status === 429 || response.status >= 500) && attempt < 1) {
    await new Promise((r) => setTimeout(r, 2500));
    return graphqlRequest(token, userAgent, query, variables, attempt + 1);
  }

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`GitHub GraphQL HTTP ${response.status}: ${body.slice(0, 300)}`);
  }

  const payload = await response.json();
  if (Array.isArray(payload.errors) && payload.errors.length > 0) {
    const messages = payload.errors.map((err) => err.message).join('; ');
    throw new Error(`GitHub GraphQL error: ${messages}`);
  }

  return payload.data;
}

async function main() {
  const token = process.env.GITHUB_TOKEN?.trim();
  if (!token) {
    console.log('GITHUB_TOKEN is not set. Skipping GitHub GraphQL fetch (render will use sample data).');
    return;
  }

  const config = JSON.parse(await readFile(CONFIG_PATH, 'utf8'));
  const login = config.username;
  if (!login) {
    throw new Error('Missing "username" in profile/config.json');
  }

  const userAgent = `${login}-profile-cards`;
  const to = new Date();
  const from = new Date(to);
  from.setUTCFullYear(from.getUTCFullYear() - 1);

  const overview = await graphqlRequest(token, userAgent, PROFILE_QUERY, {
    login,
    from: from.toISOString(),
    to: to.toISOString(),
  });

  const user = overview?.user;
  if (!user) {
    throw new Error(`GitHub user "${login}" not found.`);
  }

  // Paginate all public owned non-fork repositories to compute stars, language byte sizes, and live project metadata
  let stars = 0;
  const languageMap = new Map();
  const projectsMeta = {};
  let cursor = null;
  let hasNextPage = true;
  let pageCount = 0;

  while (hasNextPage && pageCount < 20) {
    const repoData = await graphqlRequest(token, userAgent, REPOS_QUERY, { login, cursor });
    const repoConn = repoData?.user?.repositories;
    const nodes = repoConn?.nodes ?? [];

    for (const repo of nodes) {
      stars += repo.stargazerCount ?? 0;
      if (repo.name) {
        projectsMeta[repo.name.toLowerCase()] = {
          name: repo.name,
          isPublic: true,
          stars: repo.stargazerCount ?? 0,
          forks: repo.forkCount ?? 0,
          pushedAt: repo.pushedAt ? String(repo.pushedAt).slice(0, 10) : null,
          language: repo.primaryLanguage?.name || null,
        };
      }
      const edges = repo.languages?.edges ?? [];
      for (const edge of edges) {
        const langName = edge?.node?.name;
        const size = edge?.size ?? 0;
        if (!langName || size <= 0) continue;
        const existing = languageMap.get(langName) ?? {
          name: langName,
          color: edge.node.color || null,
          size: 0,
        };
        existing.size += size;
        if (!existing.color && edge.node.color) existing.color = edge.node.color;
        languageMap.set(langName, existing);
      }
    }

    hasNextPage = Boolean(repoConn?.pageInfo?.hasNextPage);
    cursor = repoConn?.pageInfo?.endCursor ?? null;
    pageCount += 1;
  }

  const languages = [...languageMap.values()].sort((a, b) => b.size - a.size);
  const collection = user.contributionsCollection;
  const calendar = collection.contributionCalendar;
  const commits =
    (collection.totalCommitContributions ?? 0) + (collection.restrictedContributionsCount ?? 0);

  const result = {
    fetchedAt: to.toISOString(),
    username: user.login,
    stats: {
      commits,
      pullRequests: user.pullRequests?.totalCount ?? collection.totalPullRequestContributions ?? 0,
      issues: user.issues?.totalCount ?? collection.totalIssueContributions ?? 0,
      stars,
      repos: user.repositories?.totalCount ?? 0,
      followers: user.followers?.totalCount ?? 0,
      following: user.following?.totalCount ?? 0,
    },
    activityBreakdown: {
      commits,
      pullRequests: collection.totalPullRequestContributions ?? 0,
      issues: collection.totalIssueContributions ?? 0,
      reviews: collection.totalPullRequestReviewContributions ?? 0,
      reposCreated: collection.totalRepositoryContributions ?? 0,
      calendarTotal: calendar.totalContributions ?? 0,
    },
    projectsMeta,
    languages,
    calendar: {
      totalContributions: calendar.totalContributions ?? 0,
      weeks: (calendar.weeks ?? []).map((week) =>
        (week.contributionDays ?? []).map((day) => ({
          date: day.date,
          count: day.contributionCount ?? 0,
          level: day.contributionLevel ?? 'NONE',
        }))
      ),
    },
  };

  await mkdir(dirname(OUTPUT_PATH), { recursive: true });
  await writeFile(OUTPUT_PATH, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
  console.log(
    `Fetched GitHub profile data for @${user.login}: ${result.calendar.totalContributions} contributions, ${result.stats.repos} repos, ${result.stats.stars} stars.`
  );
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
