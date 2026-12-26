# Evaluation

Compares prompts and models on the same findings. `corpus.json` lists the projects, each at a fixed commit. The open-source ones are vulnerable on purpose, and their licences allow this use. Their code is downloaded when needed and not stored here.

```sh
npm run abhay -- eval --list   # list the findings, without AI and without cost
npm run abhay -- eval          # ask the AI about every finding
```

The second command writes two files to `evals/results/<time>/`:

- `review.md`: each finding with the explanation and diff
- `scores.csv`: one row per finding. Fill in `fix_correct` and `explanation_clear` with `yes` or `no`

A fix is correct when it removes the problem, keeps the normal behaviour and adds no new problem. Score by hand. At least half of the fixes must be correct before you rely on a prompt or model.
