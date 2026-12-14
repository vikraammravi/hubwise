"use client";
import { useMemo, useState } from "react";
import { catalogCategory, matchesCatalogFilter } from "@/features/catalog/domain";
export function useCatalogFilters<T extends {name:string;category:string}>(items:T[]|null) {
  const [search,setSearch]=useState("");
  const [chosen,setCategory]=useState("");
  const categories=useMemo(()=>Array.from(new Set<string>((items??[]).map(item=>catalogCategory(item.category)))).sort((a,b)=>a.localeCompare(b,"en",{sensitivity:"base"})),[items]);
  // A category can leave the list while it is chosen; its filter goes with it.
  const category=categories.includes(chosen)?chosen:"";
  const filtered=useMemo(()=>items?.filter(item=>matchesCatalogFilter(item,search,category))??null,[items,search,category]);
  return {search,category,categories,filtered,setSearch,setCategory};
}
