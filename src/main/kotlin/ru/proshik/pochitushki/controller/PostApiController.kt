package ru.proshik.pochitushki.controller

import java.io.IOException
import java.net.MalformedURLException
import java.net.URL
import java.util.Locale
import jakarta.servlet.http.HttpServletResponse
import org.jsoup.Jsoup
import org.springframework.http.HttpStatus
import org.springframework.http.ResponseEntity
import org.springframework.stereotype.Controller
import org.springframework.ui.Model
import org.springframework.web.bind.annotation.CookieValue
import org.springframework.web.bind.annotation.DeleteMapping
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.PathVariable
import org.springframework.web.bind.annotation.PostMapping
import org.springframework.web.bind.annotation.RequestAttribute
import org.springframework.web.bind.annotation.RequestMapping
import org.springframework.web.bind.annotation.RequestParam
import org.springframework.web.bind.annotation.ResponseBody
import org.springframework.web.server.ResponseStatusException
import ru.proshik.pochitushki.configuration.JwtAuthInterceptor
import ru.proshik.pochitushki.model.FeedSort
import ru.proshik.pochitushki.model.PostType
import org.springframework.http.HttpHeaders
import ru.proshik.pochitushki.service.ConcurrentPostMoveException
import ru.proshik.pochitushki.service.CoverView
import ru.proshik.pochitushki.service.PostViewService
import ru.proshik.pochitushki.service.OgImageProxyService
import ru.proshik.pochitushki.service.PostService
import ru.proshik.pochitushki.service.RateLimitService
import ru.proshik.pochitushki.service.SsrfValidationException
import ru.proshik.pochitushki.service.UrlSecurityValidator
import ru.proshik.pochitushki.service.metrics.AppMetrics

@Controller
@RequestMapping("/api/v1/posts")
class PostApiController(
    private val postService: PostService,
    private val urlSecurityValidator: UrlSecurityValidator,
    private val postViewService: PostViewService,
    private val ogImageProxyService: OgImageProxyService,
    private val rateLimitService: RateLimitService,
    private val metrics: AppMetrics,
) {

    /**
     * The next page of a list. The feed (`unread`) and "all" keep the order of the page they
     * continue (`sort` from the sentinel; the reader's [FeedSort] without it), an optional `label`
     * (the filter's sentinel carries it), and their date headings: a page after the first also
     * reads the post just before it, so the heading of a group that continues across the seam
     * is not printed again. `label` and `sort` are text and ignored where they do not apply.
     */
    @GetMapping("/fragment")
    fun fragment(
        @RequestAttribute("userId") userId: Long,
        @RequestParam type: String,
        @RequestParam offset: Int,
        @RequestParam(required = false) label: String?,
        @RequestParam(required = false) sort: String?,
        @CookieValue(value = "pochitushki-view", required = false) viewCookie: String?,
        @RequestAttribute(JwtAuthInterceptor.SHOW_OG_COVERS) showOgCovers: Boolean,
        @RequestAttribute(JwtAuthInterceptor.FEED_SORT) feedSort: FeedSort,
        locale: Locale,
        model: Model
    ): String {
        val postType = PostType.entries.firstOrNull { it.value == type }
            ?: throw ResponseStatusException(HttpStatus.BAD_REQUEST, "Unknown post type: $type")
        if (offset < 0) {
            throw ResponseStatusException(HttpStatus.BAD_REQUEST, "offset must be >= 0")
        }
        val shelf = postType in SHELVES
        // Only the feed and "all" are filtered and sorted; the label cannot reach another
        // user's posts either way — the query is scoped to the caller's rows.
        val order = if (shelf) sort?.let(FeedSort::from) ?: feedSort else FeedSort.NEWEST
        val labelId = if (shelf) label?.toLongOrNull() else null

        val covers: List<CoverView>
        val pageSize: Int
        if (shelf) {
            val from = if (offset > 0) offset - 1 else 0
            val fetched = postService.getPosts(userId, postType, PAGE_SIZE + (offset - from), from, order, labelId)
            val previous = if (offset > 0) fetched.firstOrNull() else null
            val posts = if (offset > 0) fetched.drop(1) else fetched
            covers = postViewService.groupedCards(posts, previous, showOgCovers, locale)
            pageSize = posts.size
        } else {
            val posts = postService.getPosts(userId, postType, PAGE_SIZE, offset)
            covers = postViewService.cards(posts, showOgCovers, locale)
            pageSize = posts.size
        }
        model.addAttribute("covers", covers)
        model.addAttribute("pageType", type)
        model.addAttribute(
            "moreUrl",
            WebController.fragmentUrl(postType, offset + pageSize, labelId, order.takeIf { shelf }),
        )
        model.addAttribute("hasMore", pageSize == PAGE_SIZE)
        model.addAttribute("viewMode", WebController.resolveViewMode(viewCookie, postType))
        return "fragments/post-list :: posts"
    }

    /**
     * Everything carrying one label, unread and archived together.
     *
     * Pages through itself: the sentinel URL is built here, so scrolling a label view
     * keeps asking this endpoint instead of falling back to /fragment?type=… and
     * quietly appending unlabelled posts underneath the filtered ones.
     */
    @GetMapping
    fun byLabel(
        @RequestAttribute("userId") userId: Long,
        @RequestParam labelId: Long,
        @RequestParam(defaultValue = "0") offset: Int,
        @CookieValue(value = "pochitushki-view", required = false) viewCookie: String?,
        @RequestAttribute(JwtAuthInterceptor.SHOW_OG_COVERS) showOgCovers: Boolean,
        locale: Locale,
        model: Model
    ): String {
        if (offset < 0) {
            throw ResponseStatusException(HttpStatus.BAD_REQUEST, "offset must be >= 0")
        }
        val posts = postService.getPostsByLabel(userId, labelId, PAGE_SIZE, offset)
        model.addAttribute("covers", postViewService.cards(posts, showOgCovers, locale))
        model.addAttribute("pageType", PostType.ALL.value)
        model.addAttribute("moreUrl", WebController.labelFragmentUrl(labelId, offset + posts.size))
        model.addAttribute("hasMore", posts.size == PAGE_SIZE)
        model.addAttribute("viewMode", WebController.resolveViewMode(viewCookie, PostType.ALL))
        return "fragments/post-list :: posts"
    }

    /**
     * A fresh shuffle of unread posts. Unlike /fragment this replaces the list
     * instead of appending to it, so there is no offset and never a sentinel.
     */
    @GetMapping("/random-fragment")
    fun randomFragment(
        @RequestAttribute("userId") userId: Long,
        @CookieValue(value = "pochitushki-view", required = false) viewCookie: String?,
        @RequestAttribute(JwtAuthInterceptor.SHOW_OG_COVERS) showOgCovers: Boolean,
        locale: Locale,
        model: Model
    ): String {
        val posts = postService.getRandomPosts(userId, RANDOM_SIZE)
        model.addAttribute("covers", postViewService.cards(posts, showOgCovers, locale))
        model.addAttribute("pageType", PostType.UNREAD.value)
        model.addAttribute("moreUrl", null)
        model.addAttribute("hasMore", false)
        model.addAttribute("viewMode", WebController.resolveViewMode(viewCookie, PostType.UNREAD))
        return "fragments/post-list :: posts"
    }

    @PostMapping
    fun addPost(
        @RequestAttribute("userId") userId: Long,
        @RequestParam url: String,
        @RequestParam(required = false) view: String?,
        @CookieValue(value = "pochitushki-view", required = false) viewCookie: String?,
        @RequestAttribute(JwtAuthInterceptor.SHOW_OG_COVERS) showOgCovers: Boolean,
        locale: Locale,
        model: Model,
        response: HttpServletResponse,
    ): String {
        // Each save makes the server fetch a URL the caller chose, so it is budgeted: otherwise
        // one account is a traffic amplifier pointed at someone else's host, and a loop of
        // requests keeps every Tomcat thread busy on outbound I/O.
        if (!rateLimitService.tryAcquire(userId, RateLimitService.Action.ADD_POST)) {
            throw ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS, "Too many requests")
        }

        val parsedUrl = try {
            URL(url).also { u ->
                if (u.protocol !in listOf("http", "https")) {
                    throw MalformedURLException("Unsupported scheme: ${u.protocol}")
                }
            }
        } catch (e: MalformedURLException) {
            throw ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid URL")
        }
        val post = try {
            val result = try {
                postService.addPost(parsedUrl, userId)
            } catch (e: SsrfValidationException) {
                throw ResponseStatusException(HttpStatus.BAD_REQUEST, "URL not allowed")
            }
            // POCH-002: ссылка уже была непрочитанной — отдаём существующую карточку
            // и помечаем ответ, чтобы клиенты (расширение) показали «уже сохранено».
            if (result.alreadySaved) {
                response.setHeader("X-Already-Saved", "1")
            }
            postService.getPost(result.postId, userId, PostType.UNREAD)
                ?: throw ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "Post not found after insert")
        } catch (e: Exception) {
            // The same failure as in the bot: the user's link is not saved. A refused URL is not one.
            if (e !is ResponseStatusException || e.statusCode.is5xxServerError) {
                metrics.operationFailed(AppMetrics.Operation.SAVE_POST)
            }
            throw e
        }
        model.addAttribute("cv", postViewService.card(post, showOgCovers, locale))
        model.addAttribute("type", PostType.UNREAD.value)
        // The submitting page reports its current mode so the returned card matches it.
        model.addAttribute(
            "viewMode",
            when (view) {
                "shelf", "list" -> view
                else -> WebController.resolveViewMode(viewCookie, PostType.UNREAD)
            }
        )
        model.addAttribute("pageType", PostType.UNREAD.value)
        return "fragments/post-card :: card"
    }

    /**
     * Archiving moves the row to another table under a new id, so the response
     * carries it: without it the undo toast has nothing to send back. htmx ignores
     * the body (hx-swap="delete"); only app.js reads it.
     */
    @PostMapping("/{id}/archive")
    @ResponseBody
    fun archive(
        @RequestAttribute("userId") userId: Long,
        @PathVariable id: Long
    ): ResponseEntity<Map<String, Long>> {
        val archivedId = try {
            postService.archivePost(id, userId)
        } catch (e: ConcurrentPostMoveException) {
            // Two clicks on the same card: the other one won and the post is already archived.
            throw ResponseStatusException(HttpStatus.CONFLICT, "Post was moved concurrently")
        } ?: throw ResponseStatusException(HttpStatus.NOT_FOUND, "Post not found")
        return ResponseEntity.ok(mapOf("archivedId" to archivedId))
    }

    @PostMapping("/{id}/unread")
    fun unread(
        @RequestAttribute("userId") userId: Long,
        @PathVariable id: Long
    ): ResponseEntity<Void> {
        try {
            postService.unreadPost(id, userId)
        } catch (e: ConcurrentPostMoveException) {
            throw ResponseStatusException(HttpStatus.CONFLICT, "Post was moved concurrently")
        } ?: throw ResponseStatusException(HttpStatus.NOT_FOUND, "Post not found")
        return ResponseEntity.ok().build()
    }

    @PostMapping("/{id}/favorite")
    fun favorite(
        @RequestAttribute("userId") userId: Long,
        @PathVariable id: Long,
        @RequestParam type: String,
        @RequestAttribute(JwtAuthInterceptor.SHOW_OG_COVERS) showOgCovers: Boolean,
        locale: Locale,
        model: Model
    ): String {
        val postType = PostType.entries.firstOrNull { it.value == type }
            ?: throw ResponseStatusException(HttpStatus.BAD_REQUEST, "Unknown post type: $type")
        postService.toggleFavorite(id, userId, postType)
            ?: throw ResponseStatusException(HttpStatus.NOT_FOUND, "Post not found")
        val post = postService.getPost(id, userId, postType)
            ?: throw ResponseStatusException(HttpStatus.NOT_FOUND, "Post not found")
        // Rendered for API symmetry; the web client calls this with hx-swap="none".
        model.addAttribute("cv", postViewService.card(post, showOgCovers, locale))
        model.addAttribute("type", type)
        model.addAttribute("viewMode", "list")
        model.addAttribute("pageType", type)
        return "fragments/post-card :: card"
    }

    @DeleteMapping("/{id}")
    fun delete(
        @RequestAttribute("userId") userId: Long,
        @PathVariable id: Long,
        @RequestParam type: String
    ): ResponseEntity<Void> {
        val postType = PostType.entries.firstOrNull { it.value == type }
            ?: throw ResponseStatusException(HttpStatus.BAD_REQUEST, "Unknown post type: $type")
        val deleted = postService.deletePost(id, userId, postType)
        if (deleted == 0) {
            throw ResponseStatusException(HttpStatus.NOT_FOUND, "Post not found")
        }
        return ResponseEntity.ok().build()
    }

    /**
     * The cover photo, fetched and cached by us rather than by the reader's browser.
     * Ownership is enforced by getPost(userId), so this cannot be used to make the
     * server fetch an arbitrary url — only one already saved by the caller.
     */
    @GetMapping("/{id}/cover-image")
    @ResponseBody
    fun coverImage(
        @RequestAttribute("userId") userId: Long,
        @PathVariable id: Long,
        @RequestParam(defaultValue = "unread") type: String,
    ): ResponseEntity<ByteArray> {
        // Only the two real tables; "all"/"favorites" would blow up getPost or alias
        // to the same rows anyway.
        val postType = if (type == PostType.ARCHIVE.value) PostType.ARCHIVE else PostType.UNREAD

        val post = postService.getPost(id, userId, postType)
            ?: return ResponseEntity.notFound().build()
        val imageUrl = post.ogImageUrl?.takeIf { it.isNotBlank() }
            ?: return ResponseEntity.notFound().build()
        val image = ogImageProxyService.fetch(imageUrl)
            ?: return ResponseEntity.notFound().build()

        return ResponseEntity.ok()
            .header(HttpHeaders.CONTENT_TYPE, image.contentType)
            .header(HttpHeaders.CACHE_CONTROL, OgImageProxyService.CACHE_CONTROL)
            .body(image.bytes)
    }

    @GetMapping("/{id}/og-image")
    @ResponseBody
    fun getOgImage(
        @RequestAttribute("userId") userId: Long,
        @PathVariable id: Long,
        @RequestParam(defaultValue = "unread") type: String
    ): ResponseEntity<Map<String, String>> {
        val postType = PostType.entries.firstOrNull { it.value == type } ?: PostType.UNREAD

        val post = postService.getPost(id, userId, postType)
            ?: return ResponseEntity.notFound().build()

        if (!urlSecurityValidator.isAllowed(post.url)) {
            return ResponseEntity.notFound().build()
        }

        return try {
            val doc = Jsoup.connect(post.url).followRedirects(false).timeout(5000).get()
            val ogImage = doc.select("meta[property=og:image]").attr("content").takeIf { it.isNotBlank() }
                ?: doc.select("meta[name=twitter:image]").attr("content").takeIf { it.isNotBlank() }
            if (ogImage != null) ResponseEntity.ok(mapOf("ogImageUrl" to ogImage))
            else ResponseEntity.notFound().build()
        } catch (e: IOException) {
            ResponseEntity.notFound().build()
        }
    }

    companion object {
        const val PAGE_SIZE = 20

        /** How many covers one shuffle of /random deals out. */
        const val RANDOM_SIZE = 8

        /** Lists with the reader's order, the label filter and date headings. */
        private val SHELVES = setOf(PostType.UNREAD, PostType.ALL)
    }
}
