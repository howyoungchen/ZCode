#!/usr/bin/env -S pnpm exec tsx
// 基线是实际迁移产物；校验旧列/主键/索引兼容，并要求 schema 变更显式更新可审阅基线。
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { projectStorage } from "../packages/services/src/project-storage/index.js";
import { runTasksDatabaseMigrations } from "../packages/services/src/session/tasksDatabase/migrations.js";
import { TaskIndexRepo } from "../packages/services/src/session/taskIndexRepo.js";
import { AutomationRepo } from "../packages/services/src/session/automationRepo.js";
import { OffPeakTaskRepo } from "../packages/services/src/session/offPeakTaskRepo.js";
import { getTasksIndexDatabasePath, setDataBaseDir } from "../packages/services/src/paths.js";
import { SQLITE_MIGRATIONS } from "../apps/zcode-cli/packages/adapters/src/storage/session-store/migrations.js";
import { sqliteMigrations } from "../packages/shared/src/sqlite-migrations/index.js";
import { assertAdditiveSchema, dumpSqliteSchema } from "./sqlite-schema-contract.mjs";

const p12MigrationId = "0008_task_unarchive_retention";
const upstreamMigrationId = "0011_task_unarchived_at";
// 原始已发布的 checksum 输入。保持与当前迁移定义独立，防止测试一起漂移。
const p12Checksum = createHash("sha256")
  .update(JSON.stringify(["ALTER TABLE tasks ADD COLUMN unarchived_at INTEGER"]))
  .digest("hex");

async function checkUnarchiveUpgrade(directory: string): Promise<void> {
  for (const fixture of ["fresh", "ancestor", "p12", "upstream-4.2"]) {
    const path = join(directory, `unarchive-${fixture}.sqlite`);
    const db = new DatabaseSync(path);
    const context = { backupDirectories: [directory] };
    try {
      const migrate = async () => {
        const tasks = await runTasksDatabaseMigrations(db, path);
        const projects = await projectStorage.migrate(db, context);
        return [...tasks.applied, ...projects.applied];
      };
      const preserved = fixture === "p12" || fixture === "upstream-4.2";
      if (fixture !== "fresh") {
        await migrate();
        // 祖先同时缺少列和两条记录。另两个发行版各自持有本发行的历史账本。
        if (fixture !== "p12")
          db.prepare("DELETE FROM tasks_schema_migration WHERE id=?").run(p12MigrationId);
        if (fixture !== "upstream-4.2")
          db.prepare("DELETE FROM schema_migration WHERE id=?").run(upstreamMigrationId);
        if (!preserved) db.exec("ALTER TABLE tasks DROP COLUMN unarchived_at");
        db.exec(
          "INSERT INTO tasks(workspace_key, workspace_path, task_id, title, created_at, updated_at) VALUES ('/test', '/test', 'sample', 'sample', 123, 456)",
        );
        if (preserved) db.exec("UPDATE tasks SET unarchived_at=789 WHERE task_id='sample'");
      }
      const priorP12 =
        fixture === "p12"
          ? db.prepare("SELECT * FROM tasks_schema_migration WHERE id=?").get(p12MigrationId)
          : undefined;
      const priorUpstream =
        fixture === "upstream-4.2"
          ? db.prepare("SELECT * FROM schema_migration WHERE id=?").get(upstreamMigrationId)
          : undefined;
      await migrate();
      assert.equal(
        db
          .prepare("PRAGMA table_info(tasks)")
          .all()
          .filter((column) => column.name === "unarchived_at").length,
        1,
        fixture,
      );
      const p12 = db.prepare("SELECT * FROM tasks_schema_migration WHERE id=?").get(p12MigrationId);
      assert.equal(p12?.checksum, p12Checksum, fixture);
      const upstream = db
        .prepare("SELECT * FROM schema_migration WHERE id=?")
        .get(upstreamMigrationId);
      assert.ok(upstream, fixture);
      if (priorP12) assert.deepEqual(p12, priorP12);
      if (priorUpstream) assert.deepEqual(upstream, priorUpstream);
      if (fixture !== "fresh") {
        const task = db
          .prepare("SELECT title, updated_at, unarchived_at FROM tasks WHERE task_id='sample'")
          .get();
        assert.equal(task?.title, "sample", fixture);
        assert.equal(task?.updated_at, 456, fixture);
        assert.equal(task?.unarchived_at, preserved ? 789 : null, fixture);
        db.exec("UPDATE tasks SET title='legacy write' WHERE task_id='sample'");
      }
      assert.deepEqual(await migrate(), [], fixture);
      if (fixture !== "fresh")
        assert.equal(
          db.prepare("SELECT title FROM tasks WHERE task_id='sample'").get()?.title,
          "legacy write",
          fixture,
        );
      console.log(`SQLite unarchive migration compatible: ${fixture}`);
    } finally {
      db.close();
    }
  }
}

process.chdir(fileURLToPath(new URL("..", import.meta.url)));
const update = process.argv.includes("--update");
const base =
  process.env.CI_MERGE_REQUEST_DIFF_BASE_SHA || process.env.SQLITE_SCHEMA_BASE_REF || "HEAD";
const exec = promisify(execFile);
await exec("git", ["rev-parse", "--verify", `${base}^{commit}`]);
const directory = await mkdtemp(join(tmpdir(), "zcode-schema-check-"));
const cli = new DatabaseSync(":memory:");
setDataBaseDir(directory);
const repos = [new AutomationRepo(), new OffPeakTaskRepo(), new TaskIndexRepo()];
try {
  await checkUnarchiveUpgrade(directory);
  for (const repo of repos) await repo.ensureReady();
  const app = new DatabaseSync(getTasksIndexDatabasePath(), { readOnly: true });
  let appSql: string;
  try {
    appSql = dumpSqliteSchema(app);
  } finally {
    app.close();
  }
  await sqliteMigrations.migrate(cli, SQLITE_MIGRATIONS, {
    database: "cli",
    backupDirectories: [directory],
    appliedAtColumn: "time_applied",
  });
  const schemas = [
    ["packages/services/src/project-storage/schema.baseline.sql", appSql],
    [
      "apps/zcode-cli/packages/adapters/src/storage/session-store/schema.baseline.sql",
      dumpSqliteSchema(cli),
    ],
  ];
  for (const [path, current] of schemas) {
    // 旧基线来自目标 git 状态；修改本地基线不能绕过只增约束。
    let previous: string | undefined;
    try {
      previous = (await exec("git", ["show", `${base}:${path}`])).stdout;
    } catch {
      /* 首次引入该库的基线时没有历史文件。 */
    }
    if (previous) assertAdditiveSchema(previous, current);
    if (update) await writeFile(path, current);
    else {
      const baseline = await readFile(path, "utf8");
      assertAdditiveSchema(baseline, current);
      assertAdditiveSchema(current, baseline);
      if (baseline !== current)
        throw new Error(`Schema baseline differs: ${path}; review then run pnpm db:schema:update`);
    }
    console.log(`SQLite schema compatible: ${path}`);
  }
} finally {
  for (const repo of repos.toReversed()) repo.close();
  cli.close();
  setDataBaseDir(null);
  await rm(directory, { recursive: true, force: true });
}
