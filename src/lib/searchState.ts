import { CURRENCIES } from "./format";
import type { Currency, ListingPurpose, PropertyType } from "./types";

export interface SearchState {
  city: string;
  district: string;
  purpose: ListingPurpose | null;
  propertyType: PropertyType | null;
  minPrice: string;
  maxPrice: string;
  currency: Currency | null;
  minBedrooms: string;
}

export const EMPTY_SEARCH_STATE: SearchState = {
  city: "",
  district: "",
  purpose: null,
  propertyType: null,
  minPrice: "",
  maxPrice: "",
  currency: null,
  minBedrooms: "",
};

const PURPOSES: readonly ListingPurpose[] = ["sale", "rent"];
const PROPERTY_TYPES: readonly PropertyType[] = [
  "villa",
  "apartment",
  "land",
  "office",
  "farm",
  "shop",
  "showroom",
  "warehouse",
  "building",
];

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function parseSearchState(raw: string | null): SearchState {
  if (!raw) return { ...EMPTY_SEARCH_STATE };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ...EMPTY_SEARCH_STATE };
  }
  if (!parsed || typeof parsed !== "object") return { ...EMPTY_SEARCH_STATE };
  const value = parsed as Record<string, unknown>;
  return {
    city: text(value.city),
    district: text(value.district),
    purpose: PURPOSES.includes(value.purpose as ListingPurpose)
      ? (value.purpose as ListingPurpose)
      : null,
    propertyType: PROPERTY_TYPES.includes(value.propertyType as PropertyType)
      ? (value.propertyType as PropertyType)
      : null,
    minPrice: text(value.minPrice),
    maxPrice: text(value.maxPrice),
    currency: CURRENCIES.includes(value.currency as Currency)
      ? (value.currency as Currency)
      : null,
    minBedrooms: text(value.minBedrooms),
  };
}

export function serializeSearchState(state: SearchState): string {
  return JSON.stringify(state);
}
