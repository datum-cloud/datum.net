/**
 * Loads everything the blog index needs from the cached Strapi article list.
 * Pages call this, 404 on `notFound`, then render <BlogIndex data={...} />.
 */
import { getStrapiMediaUrl } from '../../types/strapi';
import {
  categoriesOf,
  filterPosts,
  paginate,
  parseBlogIndexQuery,
  pickFeatured,
  rowCategoriesOf,
  toBlogPost,
  topicsOf,
  type BlogIndexQuery,
  type BlogPost,
  type BlogTerm,
  type Page,
} from '../blogIndex';
import { fetchStrapiArticles } from './articles';

/** Latest posts per Blog Type row (rows are switched on per Blog Type in the CMS). */
const SPOTLIGHT_SIZE = 3;

export interface BlogIndexData {
  base: string;
  query: BlogIndexQuery;
  activeCategory?: BlogTerm;
  categories: BlogTerm[];
  topics: BlogTerm[];
  /**
   * Shown on every index view so filtering in place never moves the filter bar
   * (the search box would jump while typing if the hero came and went).
   */
  featured: BlogPost[];
  page: Page<BlogPost>;
  /** Posts matching the current filters, hero included, so the count is the same on every page. */
  total: number;
  spotlights: { category: BlogTerm; posts: BlogPost[] }[];
  notFound: boolean;
}

interface LoadOptions {
  categorySlug?: string;
  pathPage: number;
  searchParams: URLSearchParams;
}

export async function loadBlogIndex({
  categorySlug,
  pathPage,
  searchParams,
}: LoadOptions): Promise<BlogIndexData> {
  const articles = await fetchStrapiArticles();
  const posts = articles.map((a) => toBlogPost(a, getStrapiMediaUrl));
  const query = parseBlogIndexQuery(searchParams, pathPage);
  const categories = categoriesOf(posts);
  const activeCategory = categories.find((c) => c.slug === categorySlug);
  const base = categorySlug ? `/blog/category/${categorySlug}` : '/blog';

  const isUnfilteredHome = !categorySlug && !query.topic && !query.q;
  const featured = pickFeatured(posts);

  const filtered = filterPosts(posts, { category: categorySlug, topic: query.topic, q: query.q });
  // In the unfiltered list the featured posts would repeat, so leave them out there;
  // filtered results list them like any other match.
  const featuredSlugs = new Set(featured.map((p) => p.slug));
  const listed = isUnfilteredHome ? filtered.filter((p) => !featuredSlugs.has(p.slug)) : filtered;
  const page = paginate(listed, query.page, query.perPage);

  const spotlights =
    isUnfilteredHome && query.page === 1
      ? rowCategoriesOf(articles).map((category) => ({
          category,
          posts: filterPosts(posts, { category: category.slug }).slice(0, SPOTLIGHT_SIZE),
        }))
      : [];

  return {
    base,
    query,
    activeCategory,
    categories,
    // Topics offered are the ones present in the current category, so none leads to an empty list.
    topics: topicsOf(categorySlug ? filterPosts(posts, { category: categorySlug }) : posts),
    featured,
    page,
    total: filtered.length,
    spotlights,
    notFound: (categorySlug !== undefined && !activeCategory) || page.outOfRange,
  };
}
