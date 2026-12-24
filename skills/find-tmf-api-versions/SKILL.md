---
name: find-tmf-api-versions
description: >
  Find which versions of a TM Forum Open API are published (v4 Swagger, v5 OpenAPI) in the official tmforum-apis GitHub repositories, and whether the API can run v4 and v5 side by side in an ODA Component. Use this whenever the user asks "is TMF6xx published at v5?", "which versions of TMF632 exist?", "which APIs of TMFC005 / this chart could serve v4 and v5?", or before adding a v5 version to a component — and whenever another skill (create-oda-component, add-dual-version-api) needs the list of qualifying APIs and their exact spec URLs.
---

# Find TMF API versions

Answers two questions from what TM Forum has actually published, never from memory:

1. Which **v4** and **v5** versions of an Open API exist, with the exact file, raw URL and commit for each.
2. Whether the API **qualifies** for running v4 and v5 side by side over one store (the dual-version skills).

TM Forum keeps publishing v5 specifications, so always run the script. Don't reuse an old answer.

## Run it

From the repository root (Python 3, PyYAML; `helm` only for `--chart`):

```bash
python skills/find-tmf-api-versions/scripts/api_versions.py --api TMF620 TMF632
python skills/find-tmf-api-versions/scripts/api_versions.py --component TMFC005      # core exposed APIs of a published component
python skills/find-tmf-api-versions/scripts/api_versions.py --chart charts/PartyManagement
python skills/find-tmf-api-versions/scripts/api_versions.py --all                    # every API repository
```

Add `--json api-versions.json` to keep the full result (other skills read it), and `--no-cache` to ignore the one-day cache in `~/.cache/tmf-api-versions`.

The script uses a GitHub token if there is one (`GITHUB_TOKEN`, `GH_TOKEN`, or `gh auth token`). Without one, GitHub allows 60 requests an hour, which is about 20 APIs. It retries dropped connections. If it still fails, say so and give what you have; don't guess the missing versions.

## Read the result

The table has one row per API:

```
API     v4 published  v5 published  Qualifies  Why
TMF620  4.0.0, 4.1.0  5.0.0         yes        published at v4 and v5
TMF671  4.0.0, 4.1.0  -             no         no v5 specification published
TMF672  4.0.0         5.1.0         no         the ODA Canvas requires TMF672 at v5, ...
```

The JSON adds, per API, `repository`, `branch`, `commit`, and `files[version] = {file, url}`. Each `url` is pinned to the commit, so a later skill downloads exactly the file that was checked.

## The qualifying rule

An API qualifies only when **all** of these hold:

- A v4 Swagger **and** a v5 OpenAPI specification are published in its `tmforum-apis` repository.
- It is not **TMF672**. The ODA Canvas requires TMF672 at v5, so it's always v5 only, and the dual-version choice is never offered for it.
- It is not **TMF669**, which is a security-function API.

When the input is a component or a chart, only **core-function exposed APIs** are listed. Dependent APIs, the security and management functions, MCP and metrics APIs are left out, because the dual-version skills don't apply to them.

## Tell the user

- List the qualifying APIs with their v4 and v5 minor versions. Several minors are normal (TMF620 has v4 4.0.0 and 4.1.0), and the user picks one of each.
- For each API that doesn't qualify, give the reason in one line.
- If nothing qualifies (for example, Product Catalog today: TMF620 is done, TMF671 has no v5, and TMF672 is excluded), say so plainly.
