"use client";

import { useEffect } from "react";
import { signOut } from "next-auth/react";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";

export function SessionGuard() {
  const router = useRouter();
  const { data } = useQuery({
    queryKey: ["me-status"],
    queryFn: async () => {
      const res = await fetch("/api/me/status");
      if (res.status === 401) return { status: "unauthenticated" };
      return res.json() as Promise<{ status: string }>;
    },
    refetchInterval: 60_000,
    refetchOnWindowFocus: "always",
    staleTime: 0,
    retry: false,
  });

  useEffect(() => {
    if (data?.status === "unauthenticated" || data?.status === "blocked" || data?.status === "unknown") {
      signOut({ callbackUrl: "/login" });
    } else if (data?.status === "pending") {
      router.push("/pending");
    }
  }, [data, router]);

  return null;
}
