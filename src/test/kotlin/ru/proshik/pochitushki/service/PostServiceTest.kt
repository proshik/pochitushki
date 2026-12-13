package ru.proshik.pochitushki.service

import com.github.tomakehurst.wiremock.WireMockServer
import com.github.tomakehurst.wiremock.client.WireMock.aResponse
import com.github.tomakehurst.wiremock.client.WireMock.get
import com.github.tomakehurst.wiremock.client.WireMock.urlEqualTo
import com.github.tomakehurst.wiremock.core.WireMockConfiguration.wireMockConfig
import java.net.URI
import org.junit.jupiter.api.AfterEach
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertNotNull
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.jdbc.core.JdbcTemplate
import ru.proshik.pochitushki.BaseIntegrationTest
import ru.proshik.pochitushki.model.LabelTarget
import ru.proshik.pochitushki.model.PostStoreData
import ru.proshik.pochitushki.model.PostType
import ru.proshik.pochitushki.repository.PostDao

class PostServiceTest : BaseIntegrationTest() {

    @Autowired
    private lateinit var postService: PostService

    @Autowired
    private lateinit var postDao: PostDao

    @Autowired
    private lateinit var labelService: LabelService

    @Autowired
    private lateinit var jdbcTemplate: JdbcTemplate

    private var userId: Long = 0L

    private lateinit var wireMockExternalUrl: WireMockServer

    @BeforeEach
    fun setUp() {
        userId = jdbcTemplate.queryForObject(
            """INSERT INTO users(telegram_id, username, first_name, last_name, settings)
               VALUES (998, 'svcuser', 'Svc', 'User', '{"languageCode":"en","tgFeedEntriesNumber":3}'::jsonb)
               RETURNING id""",
            Long::class.java
        )!!

        wireMockExternalUrl = WireMockServer(wireMockConfig().dynamicPort())
        wireMockExternalUrl.start()
    }

    @AfterEach
    fun tearDown() {
        wireMockExternalUrl.stop()
        jdbcTemplate.execute("DELETE FROM archive_post_label")
        jdbcTemplate.execute("DELETE FROM post_label")
        jdbcTemplate.execute("DELETE FROM label")
        jdbcTemplate.execute("DELETE FROM archive_post")
        jdbcTemplate.execute("DELETE FROM post")
        jdbcTemplate.execute("DELETE FROM users")
    }

    @Test
    fun `toggleFavorite returns true on first call and false on second`() {
        val postId = postDao.addPost(PostStoreData("Title", "https://example.com", userId))

        val first = postService.toggleFavorite(postId, userId, PostType.UNREAD)
        assertTrue(first!!)

        val second = postService.toggleFavorite(postId, userId, PostType.UNREAD)
        assertFalse(second!!)
    }

    @Test
    fun `getPost returns post with correct isFavorite state`() {
        val postId = postDao.addPost(PostStoreData("Title", "https://example.com", userId))

        val beforeToggle = postService.getPost(postId, userId, PostType.UNREAD)
        assertFalse(beforeToggle!!.isFavorite)

        postService.toggleFavorite(postId, userId, PostType.UNREAD)

        val afterToggle = postService.getPost(postId, userId, PostType.UNREAD)
        assertTrue(afterToggle!!.isFavorite)
    }

    @Test
    fun `getPosts with FAVORITES returns only favorites`() {
        val favId = postDao.addPost(PostStoreData("Fav", "https://fav.com", userId))
        postDao.addPost(PostStoreData("Regular", "https://regular.com", userId))

        postService.toggleFavorite(favId, userId, PostType.UNREAD)

        val favorites = postService.getPosts(userId, PostType.FAVORITES, 10, 0)
        assertEquals(1, favorites.size)
        assertEquals(favId, favorites[0].id)
        assertTrue(favorites[0].isFavorite)
    }

    @Test
    fun `getPostCount for FAVORITES counts only favorited posts`() {
        val id1 = postDao.addPost(PostStoreData("Post 1", "https://one.com", userId))
        val id2 = postDao.addPost(PostStoreData("Post 2", "https://two.com", userId))
        postDao.addPost(PostStoreData("Post 3", "https://three.com", userId))

        postService.toggleFavorite(id1, userId, PostType.UNREAD)
        postService.toggleFavorite(id2, userId, PostType.UNREAD)

        assertEquals(2, postService.getPostCount(userId, PostType.FAVORITES))
        assertEquals(3, postService.getPostCount(userId, PostType.UNREAD))
    }

    @Test
    fun `archivePost preserves is_favorite flag`() {
        val postId = postDao.addPost(PostStoreData("Fav Post", "https://fav.com", userId))
        postService.toggleFavorite(postId, userId, PostType.UNREAD)

        postService.archivePost(postId, userId)

        val archiveCount = jdbcTemplate.queryForObject(
            "SELECT count(*) FROM archive_post WHERE user_id = ? AND is_favorite = true", Int::class.java, userId
        )!!
        assertEquals(1, archiveCount)
        assertEquals(0, postService.getPostCount(userId, PostType.UNREAD))
    }

    @Test
    fun `unreadPost preserves is_favorite flag`() {
        val postId = postDao.addPost(PostStoreData("Fav Post", "https://fav.com", userId))
        postService.toggleFavorite(postId, userId, PostType.UNREAD)
        postService.archivePost(postId, userId)

        val archivePostId = jdbcTemplate.queryForObject(
            "SELECT id FROM archive_post WHERE user_id = ?", Long::class.java, userId
        )!!

        postService.unreadPost(archivePostId, userId)

        val favorites = postService.getPosts(userId, PostType.FAVORITES, 10, 0)
        assertEquals(1, favorites.size)
        assertTrue(favorites[0].isFavorite)
    }

    @Test
    fun `addPost saves post and returns id with title`() {
        wireMockExternalUrl.stubFor(
            get(urlEqualTo("/page")).willReturn(
                aResponse()
                    .withStatus(200)
                    .withHeader("Content-Type", "text/html; charset=utf-8")
                    .withBody("<html><head><title>Page Title</title></head><body></body></html>")
            )
        )

        val url = URI.create("http://localhost:${wireMockExternalUrl.port()}/page").toURL()
        val (postId, title) = postService.addPost(url, userId)

        assertTrue(postId > 0)
        assertEquals("Page Title", title)

        val post = postService.getPost(postId, userId, PostType.UNREAD)
        assertNotNull(post)
        assertEquals("Page Title", post!!.title)
    }

    @Test
    fun `addPost handles URL without title gracefully`() {
        wireMockExternalUrl.stubFor(
            get(urlEqualTo("/no-title")).willReturn(
                aResponse()
                    .withStatus(200)
                    .withHeader("Content-Type", "text/html; charset=utf-8")
                    .withBody("<html><head></head><body>No title</body></html>")
            )
        )

        val url = URI.create("http://localhost:${wireMockExternalUrl.port()}/no-title").toURL()
        val (postId, title) = postService.addPost(url, userId)

        assertTrue(postId > 0)
        // A blank <title> is stored as null, not "": the covers UI falls back to the
        // url (card) and the domain (abbrev) on null, but would render an empty
        // heading for an empty string.
        assertNull(title)
        assertNull(postService.getPost(postId, userId, PostType.UNREAD)!!.title)
    }

    @Test
    fun `addPost returns the existing unread post for a duplicate url`() {
        wireMockExternalUrl.stubFor(
            get(urlEqualTo("/dup")).willReturn(
                aResponse()
                    .withStatus(200)
                    .withHeader("Content-Type", "text/html; charset=utf-8")
                    .withBody("<html><head><title>Dup</title></head><body></body></html>")
            )
        )

        val url = URI.create("http://localhost:${wireMockExternalUrl.port()}/dup").toURL()
        val first = postService.addPost(url, userId)
        assertFalse(first.alreadySaved)

        // Повтор — даже с фрагментом: страница заново не фетчится, возвращается существующая.
        val repeatUrl = URI.create("http://localhost:${wireMockExternalUrl.port()}/dup#anchor").toURL()
        val second = postService.addPost(repeatUrl, userId)

        assertTrue(second.alreadySaved)
        assertEquals(first.postId, second.postId)
        // Заголовок не перечитывался — вернулось то, что уже в базе.
        assertNull(second.title)
        assertEquals(1, countPosts())
    }

    @Test
    fun `addPost treats trailing slash and fragment variants as the same link`() {
        wireMockExternalUrl.stubFor(
            get(urlEqualTo("/same")).willReturn(
                aResponse()
                    .withStatus(200)
                    .withHeader("Content-Type", "text/html; charset=utf-8")
                    .withBody("<html><head><title>Same</title></head><body></body></html>")
            )
        )

        val base = "http://localhost:${wireMockExternalUrl.port()}/same"
        val first = postService.addPost(URI.create(base).toURL(), userId)
        val withSlash = postService.addPost(URI.create("$base/").toURL(), userId)
        val withFragment = postService.addPost(URI.create("$base#top").toURL(), userId)

        assertFalse(first.alreadySaved)
        assertTrue(withSlash.alreadySaved)
        assertTrue(withFragment.alreadySaved)
        assertEquals(first.postId, withSlash.postId)
        assertEquals(first.postId, withFragment.postId)
        assertEquals(1, countPosts())
    }

    @Test
    fun `saving again after archiving creates a fresh unread post`() {
        wireMockExternalUrl.stubFor(
            get(urlEqualTo("/again")).willReturn(
                aResponse()
                    .withStatus(200)
                    .withHeader("Content-Type", "text/html; charset=utf-8")
                    .withBody("<html><head><title>Again</title></head><body></body></html>")
            )
        )

        val url = URI.create("http://localhost:${wireMockExternalUrl.port()}/again").toURL()
        val first = postService.addPost(url, userId)
        val archivedId = postService.archivePost(first.postId, userId)
        assertNotNull(archivedId)

        val second = postService.addPost(url, userId)

        // Архивная копия остаётся в истории; сохранение создаёт новый непрочитанный пост.
        assertFalse(second.alreadySaved)
        assertTrue(second.postId != first.postId)
        assertEquals(1, countUnread())
        assertEquals(1, countArchived())
    }

    @Test
    fun `same url for another user saves its own row`() {
        wireMockExternalUrl.stubFor(
            get(urlEqualTo("/shared")).willReturn(
                aResponse()
                    .withStatus(200)
                    .withHeader("Content-Type", "text/html; charset=utf-8")
                    .withBody("<html><head><title>Shared</title></head><body></body></html>")
            )
        )

        val otherUserId = jdbcTemplate.queryForObject(
            """INSERT INTO users(telegram_id, username, first_name, settings)
               VALUES (999, 'svcuser2', 'Svc2', '{"languageCode":"en"}'::jsonb)
               RETURNING id""",
            Long::class.java
        )!!

        val url = URI.create("http://localhost:${wireMockExternalUrl.port()}/shared").toURL()
        val mine = postService.addPost(url, userId)
        val theirs = postService.addPost(url, otherUserId)

        assertFalse(mine.alreadySaved)
        assertFalse(theirs.alreadySaved)
        assertTrue(mine.postId != theirs.postId)
        assertEquals(1, countPosts())
        assertEquals(
            1,
            jdbcTemplate.queryForObject(
                "SELECT count(*) FROM post WHERE user_id = $otherUserId",
                Int::class.java,
            ) ?: 0
        )
    }

    private fun countPosts(): Int =
        jdbcTemplate.queryForObject(
            "SELECT count(*) FROM post WHERE user_id = $userId",
            Int::class.java,
        ) ?: 0

    private fun countUnread(): Int = countPosts()

    private fun countArchived(): Int =
        jdbcTemplate.queryForObject(
            "SELECT count(*) FROM archive_post WHERE user_id = $userId",
            Int::class.java,
        ) ?: 0

    @Test
    fun `getPosts returns posts ordered by creation desc`() {
        postDao.addPost(PostStoreData("First", "https://first.com", userId))
        Thread.sleep(10)
        postDao.addPost(PostStoreData("Second", "https://second.com", userId))

        val posts = postService.getPosts(userId, PostType.UNREAD, 10, 0)
        assertEquals(2, posts.size)
        assertEquals("Second", posts[0].title)
        assertEquals("First", posts[1].title)
    }

    @Test
    fun `deletePost removes post from unread`() {
        val postId = postDao.addPost(PostStoreData("To Delete", "https://del.com", userId))

        postService.deletePost(postId, userId, PostType.UNREAD)

        assertNull(postService.getPost(postId, userId, PostType.UNREAD))
    }

    @Test
    fun `deletePost removes post from archive`() {
        val postId = postDao.addPost(PostStoreData("To Archive", "https://arch.com", userId))
        postService.archivePost(postId, userId)

        val archivePostId = jdbcTemplate.queryForObject(
            "SELECT id FROM archive_post WHERE user_id = ?", Long::class.java, userId
        )!!

        postService.deletePost(archivePostId, userId, PostType.ARCHIVE)

        assertNull(postService.getPost(archivePostId, userId, PostType.ARCHIVE))
    }

    @Test
    fun `archivePost moves post from unread to archive`() {
        val postId = postDao.addPost(PostStoreData("Move Me", "https://move.com", userId))

        postService.archivePost(postId, userId)

        assertNull(postService.getPost(postId, userId, PostType.UNREAD))
        assertEquals(1, postService.getPostCount(userId, PostType.ARCHIVE))
    }

    @Test
    fun `unreadPost moves post from archive to unread`() {
        val postId = postDao.addPost(PostStoreData("Back", "https://back.com", userId))
        postService.archivePost(postId, userId)

        val archivePostId = jdbcTemplate.queryForObject(
            "SELECT id FROM archive_post WHERE user_id = ?", Long::class.java, userId
        )!!

        postService.unreadPost(archivePostId, userId)

        assertNull(postService.getPost(archivePostId, userId, PostType.ARCHIVE))
        assertEquals(1, postService.getPostCount(userId, PostType.UNREAD))
    }

    @Test
    fun `getRandomPost returns random unread post`() {
        postDao.addPost(PostStoreData("Random", "https://random.com", userId))

        val random = postService.getRandomPost(userId)
        assertNotNull(random)
        assertEquals("Random", random!!.title)
    }

    @Test
    fun `getRandomPost returns null when empty`() {
        val random = postService.getRandomPost(userId)
        assertNull(random)
    }

    @Test
    fun `getPostCount returns correct count for each PostType`() {
        postDao.addPost(PostStoreData("U1", "https://u1.com", userId))
        val u2 = postDao.addPost(PostStoreData("U2", "https://u2.com", userId))
        postService.archivePost(u2, userId)

        assertEquals(1, postService.getPostCount(userId, PostType.UNREAD))
        assertEquals(1, postService.getPostCount(userId, PostType.ARCHIVE))
    }

    @Test
    fun `findPost returns existing post by URL`() {
        postDao.addPost(PostStoreData("Found", "https://find.com/article", userId))

        val url = URI.create("https://find.com/article").toURL()
        val found = postService.findPost(userId, PostType.UNREAD, url)
        assertEquals(1, found.size)
        assertEquals("Found", found[0].title)
    }

    @Test
    fun `findPost returns empty for unknown URL`() {
        val url = URI.create("https://unknown.com").toURL()
        val found = postService.findPost(userId, PostType.UNREAD, url)
        assertTrue(found.isEmpty())
    }

    @Test
    fun `addPost captures og image when page provides it`() {
        wireMockExternalUrl.stubFor(
            get(urlEqualTo("/with-og")).willReturn(
                aResponse()
                    .withHeader("Content-Type", "text/html")
                    .withBody(
                        """<html><head><title>T</title>
                           <meta property="og:image" content="https://cdn.example.com/img.png">
                           </head><body></body></html>"""
                    )
            )
        )

        val url = java.net.URI.create("http://localhost:${wireMockExternalUrl.port()}/with-og").toURL()
        val (postId, _) = postService.addPost(url, userId)

        val post = postDao.getPost(postId, userId, PostType.UNREAD)
        assertEquals("https://cdn.example.com/img.png", post!!.ogImageUrl)
    }

    @Test
    fun `addPost drops insecure og image`() {
        wireMockExternalUrl.stubFor(
            get(urlEqualTo("/insecure-og")).willReturn(
                aResponse()
                    .withHeader("Content-Type", "text/html")
                    .withBody(
                        """<html><head><title>T</title>
                           <meta property="og:image" content="http://cdn.example.com/img.png">
                           </head><body></body></html>"""
                    )
            )
        )

        val url = java.net.URI.create("http://localhost:${wireMockExternalUrl.port()}/insecure-og").toURL()
        val (postId, _) = postService.addPost(url, userId)

        val post = postDao.getPost(postId, userId, PostType.UNREAD)
        assertEquals(null, post!!.ogImageUrl)
    }

    @Test
    fun `posts come back carrying their labels`() {
        val postId = postDao.addPost(PostStoreData("Labelled", "https://labelled.com", userId))
        val label = labelService.createLabel(userId, "kotlin")
        labelService.attachLabel(postId, label.id, userId, LabelTarget.UNREAD)

        val posts = postService.getPosts(userId, PostType.UNREAD, 10, 0)

        assertEquals(listOf("kotlin"), posts.single().labels.map { it.name })
    }

    @Test
    fun `a post with no labels comes back with an empty list, not null`() {
        postDao.addPost(PostStoreData("Bare", "https://bare.com", userId))

        assertTrue(postService.getPosts(userId, PostType.UNREAD, 10, 0).single().labels.isEmpty())
    }

    @Test
    fun `archiving carries the labels over to the new row`() {
        val postId = postDao.addPost(PostStoreData("Labelled", "https://labelled.com", userId))
        val label = labelService.createLabel(userId, "kotlin")
        labelService.attachLabel(postId, label.id, userId, LabelTarget.UNREAD)

        val archivedId = postService.archivePost(postId, userId)!!

        val archived = postService.getPost(archivedId, userId, PostType.ARCHIVE)!!
        assertEquals(listOf("kotlin"), archived.labels.map { it.name })
    }

    @Test
    fun `moving back to the shelf carries the labels too`() {
        val postId = postDao.addPost(PostStoreData("Labelled", "https://labelled.com", userId))
        val label = labelService.createLabel(userId, "kotlin")
        labelService.attachLabel(postId, label.id, userId, LabelTarget.UNREAD)
        val archivedId = postService.archivePost(postId, userId)!!

        val unreadId = postService.unreadPost(archivedId, userId)!!

        val back = postService.getPost(unreadId, userId, PostType.UNREAD)!!
        assertEquals(listOf("kotlin"), back.labels.map { it.name })
    }

    @Test
    fun `a round trip through the archive does not duplicate labels`() {
        val postId = postDao.addPost(PostStoreData("Labelled", "https://labelled.com", userId))
        val label = labelService.createLabel(userId, "kotlin")
        labelService.attachLabel(postId, label.id, userId, LabelTarget.UNREAD)

        val archivedId = postService.archivePost(postId, userId)!!
        val unreadId = postService.unreadPost(archivedId, userId)!!

        assertEquals(1, postService.getPost(unreadId, userId, PostType.UNREAD)!!.labels.size)
        // The rows the moves left behind are gone, so their links went with them.
        assertEquals(
            1,
            jdbcTemplate.queryForObject("SELECT count(*) FROM post_label", Int::class.java)
        )
        assertEquals(
            0,
            jdbcTemplate.queryForObject("SELECT count(*) FROM archive_post_label", Int::class.java)
        )
    }

    @Test
    fun `getPostsByLabel spans both shelves`() {
        val label = labelService.createLabel(userId, "kotlin")
        val unreadId = postDao.addPost(PostStoreData("Unread", "https://unread.com", userId))
        val other = postDao.addPost(PostStoreData("Other", "https://other.com", userId))
        labelService.attachLabel(unreadId, label.id, userId, LabelTarget.UNREAD)
        val archivedId = postService.archivePost(other, userId)!!
        labelService.attachLabel(archivedId, label.id, userId, LabelTarget.ARCHIVE)

        val found = postService.getPostsByLabel(userId, label.id, 10, 0)

        assertEquals(2, found.size)
        assertEquals(2, postService.getPostCountByLabel(userId, label.id))
    }
}
