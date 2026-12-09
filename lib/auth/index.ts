// 서버·브라우저 공용으로 안전한 것만 여기서 내보낸다.
// 서버 전용: ./server (createSupabaseServerClient, getCurrentUser), ./require-user (requireUser)
// 브라우저 전용: ./client (createSupabaseBrowserClient), ./logout-button (LogoutButton)

export * from "./paths";
export { hasSupabaseEnv } from "./env";
