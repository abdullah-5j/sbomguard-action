# SBOMGuard for GitHub Actions

[![Test SBOMGuard Action](https://github.com/abdullah-5j/sbomguard-action/actions/workflows/test.yml/badge.svg)](https://github.com/abdullah-5j/sbomguard-action/actions/workflows/test.yml)

**Did your SBOM merge change which application depends on a package?** Compare two source CycloneDX 1.6 JSON files with the merged file before publishing it. [SBOMGuard](https://github.com/abdullah-5j/SBOMGuard) checks for missing packages, redirected dependencies and changes in reachability.

In the [review example](test/review), every package survives. One dependency moves between two copies of `transport`. Now `catalog` reaches `receipt` and `checkout` loses its path. The Action reports two findings even though the package count stayed the same.

## Check a merge

Save this workflow as `.github/workflows/check-sbom.yml`. Replace the three paths with your files. If another step generates the SBOMs, place the verification step immediately after the merge in that job.

```yaml
name: Check SBOM merge
on: [push, pull_request]
permissions:
  contents: read
jobs:
  verify:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      - name: Verify dependency paths
        id: sbom
        uses: abdullah-5j/sbomguard-action@v1.0.0
        with:
          source-a: sboms/checkout.cdx.json
          source-b: sboms/catalog.cdx.json
          merged: sboms/merged.cdx.json
          policy: default
```

All three paths are required and must resolve to files inside the workspace. Each source needs a nonempty inventory and resolvable references. If both have application roots, the roots must be distinct.

## Choose a policy

An **Inconsistent** result always fails the step. A **Pass** succeeds. The optional `policy` input controls **Review** results.

| Policy | When a Review succeeds |
| --- | --- |
| `default` | Always. Start here to see the findings. |
| `strict` | Never. Use this to block any Review. |
| `graph` | Only identity uncertainty remains and the declared graph is verified unchanged. |
| `assembly` | Also accepts specific verified wrapper and metadata cases. [See the rules](https://github.com/abdullah-5j/SBOMGuard/blob/main/examples/README.md#using-sbomguard-in-ci). |

## Read the results

The job summary shows the verdict, policy, finding count and link coverage. An allowed merge can still have unchecked links. Inspect `coverage` and `skipped_links` in the report before relying on a result.

| Step output | Meaning |
| --- | --- |
| `verdict` | `Pass`, `Review` or `Inconsistent` |
| `exit-code` | `0` allowed, `1` blocked, `2` invalid input or execution error |
| `findings` | Number of findings |
| `coverage` | Link comparison status, such as `complete`, `partial` or `withheld` |
| `report` | Absolute path to the JSON report in the runner's temporary directory |

A blocked merge still produces a report. Input or execution errors only provide the exit code. To retain the report, append this optional step to the same job. **Reports contain package names and paths.** Check who can read your workflow artifacts before uploading.

```yaml
      - name: Save SBOMGuard report
        if: ${{ !cancelled() && steps.sbom.outputs.report != '' }}
        uses: actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2
        with:
          name: sbomguard-report
          path: ${{ steps.sbom.outputs.report }}
          retention-days: 7
```

## Runner requirements

The Action downloads the [SBOMGuard v1.0.0 CLI](https://github.com/abdullah-5j/SBOMGuard/releases/tag/v1.0.0) from GitHub Releases and checks its archive against a [pinned SHA-256 digest](release.js) before extraction. SBOM files stay on the runner. No Rust toolchain, npm install or API token is required.

Use a runner supporting Node 24 actions and system tar. Tested platforms are Linux x64 and ARM64 (glibc 2.34+), macOS Intel and Apple Silicon, and Windows x64. For reproducible workflows, pin the Action to a full commit SHA.

## Development

Run `node --test test/action.test.js` with Node 24 and network access. The [CI matrix](.github/workflows/test.yml) also invokes the Action through GitHub's runner. The small test cases are adapted from [SBOMGuard's examples](https://github.com/abdullah-5j/SBOMGuard/tree/v1.0.0/examples).

[MIT license](LICENSE) · [Report an issue](https://github.com/abdullah-5j/sbomguard-action/issues) · [CLI and research](https://github.com/abdullah-5j/SBOMGuard)
