"use client";

import { useParams, useRouter } from "next/navigation";
import { CompanyDetailPage } from "./company-detail-page";
import { CompanyListPage } from "./company-list-page";

export function CompanyListRoute() {
  const router = useRouter();
  return (
    <CompanyListPage onOpenCompany={(id) => router.push(`/companies/${encodeURIComponent(id)}`)} />
  );
}

export function CompanyDetailRoute() {
  const { id } = useParams<{ id: string }>();
  return <CompanyDetailPage id={decodeURIComponent(id)} />;
}
