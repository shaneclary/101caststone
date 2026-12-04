import { MetadataRoute } from 'next';

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: ['/api/', '/private/', '/portal'],
    },
    sitemap: 'https://101caststone.com/sitemap.xml',
  };
}
