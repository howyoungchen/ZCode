type OAuthCallback = (url: string) => void | Promise<void>;

export function createOAuthCallbackHandler(callback: OAuthCallback) {
  return async (_event: unknown, url: string): Promise<void> => {
    try {
      await callback(url);
    } catch {
      // 业务错误由 Renderer 展示，避免异步回调失败形成未处理 rejection。
    }
  };
}
