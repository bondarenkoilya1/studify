import { defineConfig } from "orval";

export default defineConfig({
  studify: {
    input: {
      target: "../backend/docs/openapi.yaml",
      filters: {
        mode: "exclude",
        tags: ["Static", "Monitoring"],
      },
    },
    output: {
      mode: "tags-split",
      target: "src/shared/api/generated/endpoints",
      schemas: "src/shared/api/generated/model",
      client: "react-query",
      httpClient: "fetch",
      clean: true,
      // Keep generated code in the project style so diffs stay readable.
      formatter: "oxfmt",
      override: {
        mutator: {
          path: "src/shared/api/fetcher.ts",
          name: "fetcher",
        },
        fetch: {
          includeHttpResponseReturnType: false,
        },
        query: {
          useSuspenseQuery: true,
          useInvalidate: true,
          // Route loaders share queries with components; an abort signal lets
          // an unmounting observer cancel the loader's fetch with CancelledError.
          signal: false,
        },
        operations: {
          exportCurrentUser: {
            query: {
              useQuery: false,
              useSuspenseQuery: false,
              useInvalidate: false,
            },
          },
        },
      },
    },
  },
});
