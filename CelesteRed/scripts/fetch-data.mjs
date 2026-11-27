#!/usr/bin/env node
// Snapshot live numbers into src/data/ so the static site needs no runtime API calls:
//   contributions.json  GitHub contribution calendar for CelesteRed
//   modrinth.json       Modrinth downloads + icons (icons saved to public/img/modrinth/)
// GitHub token: $GITHUB_TOKEN, else `gh auth token`. It is only sent to api.github.com.

import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";

const LOGIN = "CelesteRed";
const MODRINTH_USER = "CelesteRed";
/** Projects owned by an organisation (not listed under the user) that we also show. */
const EXTRA_MODRINTH = ["cosmiq"];
const UA = { "user-agent": "CelesteRed/celeste.red (build script)" };

const dataDir = new URL("../src/data/", import.meta.url);
const iconDir = new URL("../public/img/modrinth/", import.meta.url);

function githubToken() {
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN;
  try {
    return execFileSync("gh", ["auth", "token"], { encoding: "utf8" }).trim();
  } catch {
    throw new Error("Set GITHUB_TOKEN or log in with `gh auth login`.");
  }
}

async function getJson(url, init) {
  const response = await fetch(url, init);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response.json();
}

async function contributions() {
  const query = `query($login: String!) {
    user(login: $login) {
      contributionsCollection {
        contributionCalendar {
          totalContributions
          weeks { contributionDays { date contributionCount } }
        }
      }
    }
  }`;
  const { data, errors } = await getJson("https://api.github.com/graphql", {
    method: "POST",
    headers: { ...UA, authorization: `bearer ${githubToken()}`, "content-type": "application/json" },
    body: JSON.stringify({ query, variables: { login: LOGIN } }),
  });
  if (errors?.length) throw new Error(errors.map((e) => e.message).join("; "));
  const calendar = data.user.contributionsCollection.contributionCalendar;
  const snapshot = {
    fetchedAt: new Date().toISOString().slice(0, 10),
    total: calendar.totalContributions,
    weeks: calendar.weeks.map((week) => week.contributionDays.map((day) => [day.date, day.contributionCount])),
  };
  writeFileSync(new URL("contributions.json", dataDir), `${JSON.stringify(snapshot)}\n`);
  console.log(`contributions.json: ${snapshot.total} contributions over ${snapshot.weeks.length} weeks`);
}

async function saveIcon(slug, url) {
  if (!url) return null;
  const response = await fetch(url, { headers: UA });
  if (!response.ok) return null;
  const extension = new URL(url).pathname.split(".").pop() || "png";
  const file = `${slug}.${extension}`;
  writeFileSync(new URL(file, iconDir), Buffer.from(await response.arrayBuffer()));
  return `/img/modrinth/${file}`;
}

async function modrinth() {
  mkdirSync(iconDir, { recursive: true });
  const own = await getJson(`https://api.modrinth.com/v2/user/${MODRINTH_USER}/projects`, { headers: UA });
  const extra = await Promise.all(EXTRA_MODRINTH.map((slug) => getJson(`https://api.modrinth.com/v2/project/${slug}`, { headers: UA })));
  const projects = {};
  for (const project of [...own, ...extra]) {
    projects[project.slug] = {
      title: project.title,
      type: project.project_type,
      downloads: project.downloads,
      url: `https://modrinth.com/${project.project_type === "minecraft_java_server" ? "server" : project.project_type}/${project.slug}`,
      icon: await saveIcon(project.slug, project.icon_url),
    };
  }
  writeFileSync(new URL("modrinth.json", dataDir), `${JSON.stringify({ fetchedAt: new Date().toISOString().slice(0, 10), projects }, null, 2)}\n`);
  console.log(`modrinth.json: ${Object.keys(projects).length} projects`);
}

await Promise.all([contributions(), modrinth()]);
