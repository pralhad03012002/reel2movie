// Small built-in stand-in for a dump of real movie docs (worker toMovieDoc shape), used when DEV_MOVIES is not set. 30 movies, every 4th a series.
export const sampleMovies = Array.from({ length: 30 }, (_, i) => ({
  tmdbId: 1000 + i, mediaType: i % 4 === 3 ? 'tv' : 'movie', title: `Sample Title ${i}`, year: 1995 + i, overview: `Sample overview ${i}.`,
  posterUrl: 'https://image.tmdb.org/t/p/w500/sample.jpg', backdropUrl: null, rating: 6 + (i % 4), genres: [['Drama', 'Thriller', 'Comedy', 'Sci-Fi'][i % 4]],
  trailerUrl: 'https://www.youtube.com/watch?v=sample', tagline: null, runtimeMin: 90 + i, seasons: i % 4 === 3 ? 2 : null, director: `Director ${i}`,
  cast: [{ name: `Actor ${i}`, character: `Role ${i}` }],
  providers: { IN: { stream: [{ id: 8, name: 'Netflix' }], rent: [{ id: 2, name: 'Apple TV' }] } },
}));
