---
name: research
description: Use when the user asks for the best way, the standard or idiomatic practice, or the fastest / lowest-memory / smallest way to do something technical, or to compare options ("A vs B", "which library should I use", "is X still recommended", "how do people usually do Y"). Finds the standard practice and the real alternatives, compares them on speed, memory, dependencies, safety and maturity with every number labelled as measured, sourced or estimated, brainstorms new, unproven approaches that might beat the standard ones, runs small benchmarks when numbers decide the answer, and keeps research subagents unbiased. Answers in chat; bigger questions also get a saved report.
---

# Research: best way, standard practice, trade-offs

The goal is a **decision**: what to use, what everyone else uses, and where the answer changes. It is not a literature review. Stop researching once more evidence could not change the verdict.

## 1. Pin the context

Before searching, write down the facts that change the answer:

- language and version, compiler or runtime, OS and architecture
- data size and shape (1 KB and 10 GB often have different best answers), call frequency, latency vs. throughput
- hard constraints: no new dependencies, license, binary size, safety, portability, existing code style

Read them from the repo when there is one (build files, lockfiles, the code being changed). If something that matters is unknown, don't stop to ask. Answer conditionally ("if the store is shared, …; otherwise …") and list the question under open questions. Ask up front only when the branches would need completely different research.

Also write down your **prior**, a one-line guess at the answer, before researching. It goes in the report so the user can see whether the research actually tested it. It never goes into a subagent brief (see §3).

## 2. Pick a tier

**Quick** is the default. Do the research yourself: a few searches and reads, then answer in chat.

**Deep** applies when any of these hold:
- 3 or more serious candidates, and no single authoritative source (a standard, the official docs) already ranks them for this context. If one does, read it, check its date, and stay Quick.
- sources disagree, or the best evidence is old or doesn't match the context
- speed or memory decides the question and no trustworthy number fits the context
- the choice is expensive to reverse (a core dependency, a file format, an architecture)
- the user asks for thorough research

Deep means unbiased subagents (§3), benchmarks where needed (§6), brainstorming (§4) and a saved report (§8). If a Quick run trips a Deep trigger partway through, say so and switch.

**Deep budget:** about 6 agents in total. Give a candidate its own agent only when its evidence isn't already settled. Don't spawn agents to research facts one page answers.

## 3. Unbiased subagents (Deep tier)

A subagent told what you expect tends to come back confirming it. Briefs therefore carry **facts and a task, never opinions**.

**Use fresh agents** (`general-purpose`), never a fork: a fork inherits this whole conversation, including your prior and the user's leanings.

**Put in the brief only:**
- the question, phrased neutrally
- the context facts from §1, as facts
- the agent's assignment (see the layout below)
- the return format (§3, last item)
- "Don't run benchmarks, write files or install anything. Return evidence only." Measuring is done in §6 with one harness, so agents' own numbers aren't comparable.

**Never put in the brief:**
- your prior or any "I think" or "it's probably"
- the user's preference: "I like X", "we already use X", "isn't X faster?". If an existing dependency is a real constraint, state it as a constraint ("must work alongside X v3"), not as a vote. If you don't know whether it constrains anything, say exactly that ("another service stores X hashes; unknown whether this app must read them").
- what other agents found, or which candidate is "the standard"
- leading words such as "confirm", "verify that", "why is X better", "the problem with Y", or adjectives that rank candidates

**Rewrite leading questions before briefing:**
- Leading: "Is simdjson faster than nlohmann?"
- Neutral: "Compare simdjson and nlohmann/json for parsing 50–500 MB JSON files in C++20 on Windows x64: parse speed, peak memory, API ergonomics, maintenance. Report evidence on both sides."

**Agent layout:**
- **Discovery agent** (always run in Deep): "What are the established ways to do <task> under <context>? What do the official docs, the standard library and widely used projects do?" Don't give it your candidate list, so the field isn't limited to options you already thought of.
- **One agent per candidate**, each from the *same* brief template with only the candidate's name changed, so no option gets a richer or warmer brief. Name each candidate by a bare neutral identifier (an API, library or algorithm name), and keep wording that fits only one mechanism out of the template. Each must report evidence **for and against** its candidate, its failure modes, and when *not* to use it.
- **Tie-breaker agent** when two sources or agents conflict: give it both claims with neutral labels ("Claim 1", "Claim 2"), their sources, and no hint of which one you favor. Ask it to determine which holds under the context.

- **Brainstorm agent** (see §4).

**Order:** start discovery, brainstorm and the candidate agents for candidates already known from §1 in parallel. When discovery returns, brief any serious candidate it found that's missing, using the same template.

**Return format for every agent:** claims as bullets, each with a source URL, the version or date it applies to, and `fact` (stated by the source) or `inference` (the agent's reasoning). It also lists what it could not find. Don't ask for prose verdicts. The brainstorm agent's ideas are `inference` and need a URL only where they lean on a source.

**Mapping into the table:** a `fact` you've confirmed in its source becomes `[source N]`. An unconfirmed `fact` or an `inference` becomes `[estimate]` at best. Numbers an agent measured itself are never `[measured]`.

Treat agent output as unverified. Spot-check the claims that carry the verdict by opening their sources yourself.

**Check your own bias too:**
- Before writing the verdict, compare it with your prior.
- If they match, make sure the strongest counter-evidence was actually looked for and is stated in the report.
- Don't drop a candidate because of an early impression. Drop it only for a stated reason.

## 4. Brainstorm new approaches

The established options are not always the best ones. Before writing the verdict, look for approaches that may be better under *this* context even though nobody has proven them. Do this in the Quick tier as well; there it is a short think rather than an agent.

**Where ideas come from:**
- **The theoretical floor.** What is the minimum work the task needs: bytes touched, passes over the data, allocations, syscalls, round trips? How far is each candidate from it, and what would reach it?
- **Use what this context allows.** Data that's mostly sorted or append-only, a fixed schema, a single reader, a known maximum size, and data that's known ahead of time all permit shortcuts that general-purpose libraries can't take.
- **Combine or split.** A hybrid of two candidates, or one approach for the hot path and another for the rest.
- **Change the representation.** Precompute, cache, memory-map, store the data differently, or batch the work.
- **Borrow from other fields.** How do games, databases, compilers, HPC code or embedded code solve the same shape of problem?
- **Drop a requirement.** Ask what becomes possible if one requirement is relaxed, and whether that requirement is actually needed.

In Deep tier, run one **brainstorm agent** with the neutral brief (task, context facts, constraints) plus: "Propose approaches that may beat the standard ones under this context, including untested ones. For each one, give the idea, why it could win, what could make it fail, and the cheapest experiment that would test it." Don't give it the candidate list or the findings, so its ideas aren't anchored on them.

**Handling the ideas:**
- Label every idea `[unproven]` until tested. Unproven ideas get their own section; they never mix into the proven candidates as if they were equals.
- Drop ideas that break a hard constraint, or that a quick check of the docs, the source or the arithmetic shows can't win.
- When the prototype is cheap (minutes, not hours) and numbers decide the question, build it and put it in the same §6 benchmark. An idea that wins on the benchmark *and* produces correct output becomes `[measured]`.
- A measured new idea becomes the sole verdict only if it was tested across the settings that matter (sizes, thread counts, hardware classes in the context). Otherwise give a **safe default** (the best proven option) plus **"fastest measured"** with the idea, its risks (less tested, more code, unknown edge cases) and what's left to test.
- When the prototype is expensive, list the idea under **Proposed approaches** with its expected gain, its risks and the experiment that would settle it. The verdict stays with the best proven option.
- An untested idea never becomes the verdict.

## 5. Evidence

Rank sources, strongest first:
1. Spec, standard, official docs
2. Upstream source code and tests
3. Maintainer statements, release notes, maintainers' own benchmarks (note the conflict of interest)
4. Independent benchmarks that publish their method, inputs and hardware
5. Widely used projects' actual code (what people really do)
6. Blogs, Q&A answers, forum posts

Rules:
- Every claim that matters gets a **version and date**. Flag anything older than the current major version, or older than about 2 years in a fast-moving area.
- "Standard practice" needs evidence, from docs or from what major projects do, not vibes. If the standard way is not the best way under this context, say both.
- Benchmarks from other sources count only when their input and hardware roughly match the context. Otherwise treat them as directional.
- Don't count the same claim twice. Ten blog posts repeating one benchmark is one source.

## 6. Measure when numbers decide

When speed or memory is the deciding axis and no sourced number fits the context, write a small benchmark in the scratchpad (or the project's bench directory if it has one) and run it.

- **Use one harness for all candidates**: same input, same build flags (release / `-O2` or the project's), same machine, same run.
- Write the input generator and the harness **before** looking at any candidate's results. Don't adjust the harness after seeing who wins, unless a bug is found. If one is, record the fix.
- Use each candidate the way its docs recommend. Never write a deliberately naive version of the option you expect to lose.
- Warm up, run several iterations, and report the **median** plus the spread. Measure peak memory as well as time where memory matters:
  - Windows: `PeakWorkingSetSize` / `GetProcessMemoryInfo`, or PowerShell `(Get-Process).PeakWorkingSet64`
  - Linux: `/usr/bin/time -v`
  - macOS: `/usr/bin/time -l`
  - or in-language: `tracemalloc`, a counting allocator
- Check every candidate produces the same correct output, or the timing is meaningless.
- For I/O, measure both **warm** (data in the OS cache) and **cold** runs, and record how cold was achieved. Without admin rights, flushing the cache is awkward: either rewrite or copy the file, or report warm only and say so.
- When a cost is tunable (work factors, compression levels, buffer sizes), compare at equal output quality or equal security, not at each candidate's defaults.
- Keep the number of repeats modest (about 5 warm and 3 cold) and report how noisy the machine was.
- Record the machine, OS, compiler or runtime with versions, flags, input size and the command lines.
- Don't install new tools or dependencies just to benchmark without asking. Use what's installed. If a candidate can't be built or installed here, say so and fall back to sourced numbers.

## 7. Comparison table

Columns are chosen to fit the question. Defaults:

| Option | Speed | Memory | Deps / size | Safety / correctness | Maturity | Ergonomics |

Every non-obvious cell carries a tag:
- `[measured]`: from §6, on this machine
- `[source N]`: points at the sources list
- `[unproven]`: a brainstormed idea not yet tested (§4)
- `[estimate]`: reasoned, not measured or sourced. The reasoning goes in a footnote or notes line.

An untagged number is a bug. Never invent a number. If nothing is known, write `?` and list it under open questions. Complexity (O(n), O(1) extra) may be stated untagged when it follows directly from the algorithm.

## 8. Output

### Chat (always)

```
**Verdict:** Use X. Switch to Y when <threshold: input > ~N MB / need Z / platform W>.
**Standard practice:** X — <who does it: stdlib docs, major projects> [source]. If it differs by toolchain or platform, give one line per toolchain.

<table from §7>

**Proposed approaches:** <brainstormed, unproven ideas: expected gain, risk, the experiment that would test each>
**Pitfalls:** <the mistakes people actually make with the winner>
**Open questions:** <what couldn't be settled, and what would settle it>
**Sources:** [1] title, URL (version, date) ...
```

"It depends" is allowed only together with the threshold where the answer flips.

Keep Quick answers short: the verdict, standard practice, a small table or bullets, and sources. In Deep, the chat holds the verdict, the table, the top pitfalls and the report path. Details go in the report.

### Saved report (Deep tier)

Path:
- in a repo: follow the project's convention if it has one, otherwise `docs/research/<topic-slug>.md`
- no repo: the scratchpad

Give the user the full path. Sections:
1. Question and context (the §1 facts)
2. Prior: the one-line guess written in §1, and whether the research confirmed it
3. Verdict and thresholds
4. Comparison table
5. Per-candidate notes: for, against, when not to use
6. Proposed approaches: each brainstormed idea with why it could win, risks, status (tested and how, or untested with the experiment that would settle it)
7. Benchmarks: environment, harness code (or a path to it), raw output, how to rerun
8. Sources: each with URL, version and date
9. Open questions

Don't commit the report unless asked. If writing files is blocked (for example, when running as a subagent), return the report's text instead and say it wasn't saved.

## Red flags

- A subagent brief that mentions your guess, the user's favorite, or another agent's result
- Candidate agents briefed from different templates
- A number with no tag, or a benchmark without its environment
- "Best practice" asserted without a source showing who practises it
- Verdict matches the prior, and no counter-evidence appears anywhere
- An `[unproven]` idea presented as the verdict, or mixed into the proven candidates
- No brainstorm step at all, so the answer is limited to options already known
- Researching past the point where the verdict could change
