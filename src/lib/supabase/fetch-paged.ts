type PageResult<T> = {
  data: T[] | null;
  error: { message: string } | null;
};

type FetchPagedOptions = {
  pageSize?: number;
  maxRows?: number;
};

export async function fetchPagedRows<T>(
  fetchPage: (from: number, to: number) => PromiseLike<PageResult<T>>,
  { pageSize = 1_000, maxRows = 10_000 }: FetchPagedOptions = {},
): Promise<T[]> {
  const rows: T[] = [];

  while (rows.length < maxRows) {
    const requested = Math.min(pageSize, maxRows - rows.length);
    const from = rows.length;
    const to = from + requested - 1;
    const { data, error } = await fetchPage(from, to);

    if (error) throw new Error(error.message);

    const page = data ?? [];
    rows.push(...page);

    if (page.length < requested) break;
  }

  return rows;
}
