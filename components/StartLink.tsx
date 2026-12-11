"use client";

import { useEffect, useState, type AnchorHTMLAttributes, type ReactNode } from "react";
import Link from "next/link";
import { getStartHref, isLoginHref } from "@/lib/client/api";

/**
 * "검사 시작하기" 링크(사이드바·헤더의 "검사" 메뉴도 같다). 로그인했으면 /check, 아니면 로그인 화면(돌아올 곳 /check)으로 보낸다.
 * 로그인 확인이 끝나기 전에는 /check로 두고, 그때 눌러도 proxy가 로그인 화면으로 보낸다.
 * 로그인 화면은 <a>로 전체 페이지를 새로 연다. <Link>(router 이동)는 이전 로그인 폼 단계가 남는다.
 */
export default function StartLink({
  children,
  ...rest
}: Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & { children: ReactNode }) {
  const [href, setHref] = useState("/check");

  useEffect(() => {
    let alive = true;
    void getStartHref().then((next) => {
      if (alive) setHref(next);
    });
    return () => {
      alive = false;
    };
  }, []);

  if (isLoginHref(href)) {
    return (
      <a href={href} {...rest}>
        {children}
      </a>
    );
  }
  return (
    <Link href={href} {...rest}>
      {children}
    </Link>
  );
}
