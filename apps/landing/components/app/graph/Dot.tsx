import { GRAPH_KIND_MAP, type GraphKind } from "./GraphCanvas";

/** A kind's colour, beside its name. */
export const Dot = ({ kind }: { kind: GraphKind }) => <span aria-hidden="true" className="size-2.5 flex-none rounded-full" style={{ background: `var(${GRAPH_KIND_MAP.get(kind)!.cssVar})` }} />;
