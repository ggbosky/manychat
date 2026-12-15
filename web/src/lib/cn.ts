import clsx, { type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

/** Joins class names; later Tailwind utilities override earlier conflicting ones (e.g. w-full → w-32). */
export const cn = (...v: ClassValue[]) => twMerge(clsx(v));
