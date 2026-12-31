"use client";

import dynamic from "next/dynamic";

import AnalyticsSkeleton from "@/components/AnalyticsSkeleton";

/**
 * Thin shell so the chart bundle (recharts, ~195 kB) is fetched after mount
 * instead of being part of this route's first load. The view itself is
 * unchanged — it moved to ./view.
 */
const ProductionAnalyticsView = dynamic(() => import("./view"), {
  ssr: false,
  loading: () => <AnalyticsSkeleton />,
});

export default function ProductionAnalyticsPage() {
  return <ProductionAnalyticsView />;
}
