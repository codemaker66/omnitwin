/**
 * What a visitor's browser is told about a file of the site that is not there. vercel.json sends here only what no
 * file answers: an existing one is served before any rewrite is looked at.
 *
 * The files under those addresses never change, so the header rules have a browser keep them for a year. A rule goes by
 * the address alone, so a plain "not found" under them was to be kept for a year too. And there is a moment at every
 * release when it is wrong: the page already comes from the new build, and the answer for one of its files still from
 * the old one. That browser was then told "no such file" out of its own store at every visit (T-1083). What a function
 * says about keeping goes before those rules.
 */
export default function missingFile(_request, response) {
  response.statusCode = 404;
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('Content-Type', 'text/plain; charset=utf-8');
  response.end('There is no such file.\n');
}
