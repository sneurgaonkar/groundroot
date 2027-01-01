/** The first letter of a name on a square, so that a list of companies scans well. The name always stands beside it. */
export const Initial = ({ of, large = false }: { of: string; large?: boolean }) => <span className={large ? "initial large" : "initial"} data-letter={[...of.trim()][0]?.toUpperCase() ?? "?"} aria-hidden="true" />;
