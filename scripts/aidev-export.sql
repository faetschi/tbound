-- Writes the columns that scripts/count-held-back-agent-prs.ts needs as JSON lines into ./aidev (about 1.5 GB).
-- It only selects columns. Every counting rule is in the TypeScript file.
--   mkdir aidev && duckdb < scripts/aidev-export.sql
-- Data: AIDev (hao-li/AIDev on Hugging Face, CC BY 4.0), fixed to the commits of its tags v5 and v3.
INSTALL httpfs; LOAD httpfs;
SET VARIABLE v5 = 'https://huggingface.co/datasets/hao-li/AIDev/resolve/b37f9fd1613cfec55886105bb76721918d015dc7/';
SET VARIABLE v3 = 'https://huggingface.co/datasets/hao-li/AIDev/resolve/3ca0045773097b138b064550dfd6e72229f40bee/';

-- One line per pull request, with the main language of its repository and, where v3 has one, its task label.
COPY (
  SELECT p.id, p.agent, p.merged_at IS NOT NULL AS merged, p.repo_url AS repo, r.language, t.type
  FROM read_parquet(getvariable('v5') || 'pull_request.parquet') p
  LEFT JOIN read_parquet(getvariable('v5') || 'repository.parquet') r ON r.url = p.repo_url
  LEFT JOIN read_parquet(getvariable('v3') || 'pr_task_type.parquet') t ON t.id = p.id
) TO 'aidev/prs.jsonl' (FORMAT json);

-- One line per commit: the first six characters of its message, to recognise merge commits.
COPY (
  SELECT sha, any_value(left(message, 6)) AS start
  FROM read_parquet(getvariable('v5') || 'pr_commits.parquet') GROUP BY sha
) TO 'aidev/commits.jsonl' (FORMAT json);

-- One line per changed file of a commit.
COPY (
  SELECT pr_id, sha, filename, status FROM read_parquet(getvariable('v5') || 'pr_commit_details.parquet')
) TO 'aidev/files.jsonl' (FORMAT json);
