// CHANGELOG.md has one "## 1.2.3 - 2027-03-01" heading per version, newest
// first. A version that isn't out yet says "(Unreleased)" instead of a date.
export function changelogSections(text) {
  return text.split(/^(?=## )/m).flatMap((part) => {
    const heading = part.match(/^## (\d+\.\d+\.\d+)\b(.*)/);
    if (!heading) return [];
    return [{ version: heading[1], released: /\d{4}-\d{2}-\d{2}/.test(heading[2]), notes: part.slice(part.indexOf("\n") + 1).trim() }];
  });
}

/** Negative if a is older than b. */
export function compareVersions(a, b) {
  const [x, y] = [a, b].map((version) => version.split(".").map(Number));
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}
