// O mesmo do jsx-runtime, para o servidor de desenvolvimento.
import * as base from "react/jsx-dev-runtime";
import { translate } from "./jsx-runtime";

export type { JSX } from "react";
export { Fragment } from "react";

const dev = (base as unknown as { jsxDEV: (type: unknown, props: unknown, ...rest: unknown[]) => unknown }).jsxDEV;
export const jsxDEV = (type: unknown, props: Record<string, unknown>, ...rest: unknown[]) => dev(type, translate(type, props), ...rest);
