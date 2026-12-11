import { LoaderCircle } from "lucide-react";

/**
 * 돌아가는 원. 버튼 loading(“보내는 중…” 등 문구와 함께)과 단원 “검사 중” 표시에 쓴다.
 * 크기는 아이콘 크기(size-icon-sm/md/lg)로 정한다. 색은 옆 글자 색을 따른다.
 */
export default function Spinner({ className = "size-icon-sm" }: { className?: string }) {
  return <LoaderCircle aria-hidden="true" strokeWidth={2} className={`${className} shrink-0 animate-spin`} />;
}
