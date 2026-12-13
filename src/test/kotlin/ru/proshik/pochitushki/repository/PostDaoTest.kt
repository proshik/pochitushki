package ru.proshik.pochitushki.repository

import org.junit.jupiter.api.AfterEach
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertNotEquals
import org.junit.jupiter.api.Assertions.assertNotNull
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Assertions.assertThrows
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.dao.DataIntegrityViolationException
import org.springframework.jdbc.core.JdbcTemplate
import ru.proshik.pochitushki.BaseIntegrationTest
import ru.proshik.pochitushki.model.FeedSort
import ru.proshik.pochitushki.model.PostStoreData
import ru.proshik.pochitushki.model.PostType

class PostDaoTest : BaseIntegrationTest() {

    @Autowired
    private lateinit var postDao: PostDao

    @Autowired
    private lateinit var jdbcTemplate: JdbcTemplate

    private var userId: Long = 0L
    private var userId2: Long = 0L

    @BeforeEach
    fun setUp() {
        userId = jdbcTemplate.queryForObject(
            """INSERT INTO users(telegram_id, username, first_name, last_name, settings)
               VALUES (999, 'testuser', 'Test', 'User', '{"languageCode":"en","tgFeedEntriesNumber":3}'::jsonb)
               RETURNING id""",
            Long::class.java
        )!!
        userId2 = jdbcTemplate.queryForObject(
            """INSERT INTO users(telegram_id, username, first_name, last_name, settings)
               VALUES (997, 'testuser2', 'Test2', 'User2', '{"languageCode":"en","tgFeedEntriesNumber":3}'::jsonb)
               RETURNING id""",
            Long::class.java
        )!!
    }

    @AfterEach
    fun tearDown() {
        jdbcTemplate.execute("DELETE FROM archive_post_label")
        jdbcTemplate.execute("DELETE FROM post_label")
        jdbcTemplate.execute("DELETE FROM label")
        jdbcTemplate.execute("DELETE FROM archive_post")
        jdbcTemplate.execute("DELETE FROM post")
        jdbcTemplate.execute("DELETE FROM users")
    }

    @Test
    fun `addPost creates post with isFavorite false by default`() {
        val postId = postDao.addPost(PostStoreData("Test Title", "https://example.com", userId))

        val post = postDao.getPost(postId, userId, PostType.UNREAD)

        assertNotNull(post)
        assertFalse(post!!.isFavorite)
        assertEquals("Test Title", post.title)
        assertEquals("https://example.com", post.url)
    }

    @Test
    fun `addPost refuses the same url for the same user (POCH-002 unique index)`() {
        postDao.addPost(PostStoreData("First", "https://dup.com/page", userId))

        assertThrows(DataIntegrityViolationException::class.java) {
            postDao.addPost(PostStoreData("Second", "https://dup.com/page", userId))
        }
    }

    @Test
    fun `addPost allows the same url for a different user`() {
        val mine = postDao.addPost(PostStoreData("Mine", "https://shared.com/page", userId))
        val theirs = postDao.addPost(PostStoreData("Theirs", "https://shared.com/page", userId2))

        assertNotEquals(mine, theirs)
    }

    @Test
    fun `toggleFavorite sets isFavorite to true then back to false`() {
        val postId = postDao.addPost(PostStoreData("Test Title", "https://example.com", userId))

        val afterFirstToggle = postDao.toggleFavorite(postId, userId, PostType.UNREAD)
        assertTrue(afterFirstToggle!!)

        val post = postDao.getPost(postId, userId, PostType.UNREAD)
        assertTrue(post!!.isFavorite)

        val afterSecondToggle = postDao.toggleFavorite(postId, userId, PostType.UNREAD)
        assertFalse(afterSecondToggle!!)

        val postAfterSecond = postDao.getPost(postId, userId, PostType.UNREAD)
        assertFalse(postAfterSecond!!.isFavorite)
    }

    @Test
    fun `getPosts with FAVORITES type returns only favorite posts`() {
        val favPostId = postDao.addPost(PostStoreData("Fav Post", "https://fav.com", userId))
        postDao.addPost(PostStoreData("Regular Post", "https://regular.com", userId))

        postDao.toggleFavorite(favPostId, userId, PostType.UNREAD)

        val favorites = postDao.getPosts(userId, PostType.FAVORITES, 10, 0)

        assertEquals(1, favorites.size)
        assertEquals(favPostId, favorites[0].id)
        assertTrue(favorites[0].isFavorite)
    }

    @Test
    fun `getPostCount with FAVORITES type counts only favorite posts`() {
        val postId1 = postDao.addPost(PostStoreData("Post 1", "https://one.com", userId))
        postDao.addPost(PostStoreData("Post 2", "https://two.com", userId))
        postDao.addPost(PostStoreData("Post 3", "https://three.com", userId))

        postDao.toggleFavorite(postId1, userId, PostType.UNREAD)

        assertEquals(1, postDao.getPostCount(userId, PostType.FAVORITES))
        assertEquals(3, postDao.getPostCount(userId, PostType.UNREAD))
    }

    @Test
    fun `addToArchivePost preserves is_favorite flag`() {
        val postId = postDao.addPost(PostStoreData("Fav Post", "https://fav.com", userId))
        postDao.toggleFavorite(postId, userId, PostType.UNREAD)

        postDao.addToArchivePost(postId, userId)
        postDao.deletePost(postId, userId, PostType.UNREAD)

        val archiveCount = jdbcTemplate.queryForObject(
            "SELECT count(*) FROM archive_post WHERE user_id = ? AND is_favorite = true", Int::class.java, userId
        )!!
        assertEquals(1, archiveCount)
    }

    @Test
    fun `addToUnreadPost preserves is_favorite flag`() {
        val postId = postDao.addPost(PostStoreData("Fav Post", "https://fav.com", userId))
        postDao.toggleFavorite(postId, userId, PostType.UNREAD)
        postDao.addToArchivePost(postId, userId)
        postDao.deletePost(postId, userId, PostType.UNREAD)

        val archivePostId = jdbcTemplate.queryForObject(
            "SELECT id FROM archive_post WHERE user_id = ?", Long::class.java, userId
        )!!

        postDao.addToUnreadPost(archivePostId, userId)
        postDao.deletePost(archivePostId, userId, PostType.ARCHIVE)

        val unreadPosts = postDao.getPosts(userId, PostType.UNREAD, 10, 0)
        assertEquals(1, unreadPosts.size)
        assertTrue(unreadPosts[0].isFavorite)
    }

    @Test
    fun `getPost returns null for non-existing post`() {
        val result = postDao.getPost(999999L, userId, PostType.UNREAD)
        assertNull(result)
    }

    @Test
    fun `toggleFavorite on archive_post table works correctly`() {
        val postId = postDao.addPost(PostStoreData("Post", "https://example.com", userId))
        postDao.addToArchivePost(postId, userId)
        postDao.deletePost(postId, userId, PostType.UNREAD)

        val archivePostId = jdbcTemplate.queryForObject(
            "SELECT id FROM archive_post WHERE user_id = ?", Long::class.java, userId
        )!!

        val newState = postDao.toggleFavorite(archivePostId, userId, PostType.ARCHIVE)
        assertTrue(newState!!)

        val archivePost = postDao.getPost(archivePostId, userId, PostType.ARCHIVE)
        assertTrue(archivePost!!.isFavorite)
    }

    @Test
    fun `addPost creates post and returns id`() {
        val postId = postDao.addPost(PostStoreData("My Title", "https://test.com/page", userId))

        assertTrue(postId > 0)
        val post = postDao.getPost(postId, userId, PostType.UNREAD)
        assertNotNull(post)
        assertEquals("My Title", post!!.title)
        assertEquals("https://test.com/page", post.url)
        assertEquals(userId, post.userId)
    }

    @Test
    fun `deletePost removes post`() {
        val postId = postDao.addPost(PostStoreData("To Delete", "https://delete.com", userId))

        postDao.deletePost(postId, userId, PostType.UNREAD)

        assertNull(postDao.getPost(postId, userId, PostType.UNREAD))
    }

    @Test
    fun `getPosts returns posts with pagination`() {
        postDao.addPost(PostStoreData("Post A", "https://a.com", userId))
        postDao.addPost(PostStoreData("Post B", "https://b.com", userId))
        postDao.addPost(PostStoreData("Post C", "https://c.com", userId))
        postDao.addPost(PostStoreData("Post D", "https://d.com", userId))

        val firstPage = postDao.getPosts(userId, PostType.UNREAD, 2, 0)
        assertEquals(2, firstPage.size)

        val secondPage = postDao.getPosts(userId, PostType.UNREAD, 2, 2)
        assertEquals(2, secondPage.size)

        val allUrls = (firstPage + secondPage).map { it.url }.toSet()
        assertEquals(4, allUrls.size)
    }

    @Test
    fun `getPosts returns empty list when no posts`() {
        val posts = postDao.getPosts(userId, PostType.UNREAD, 10, 0)
        assertTrue(posts.isEmpty())
    }

    @Test
    fun `findPost finds post by URL`() {
        postDao.addPost(PostStoreData("Found", "https://find-me.com/article", userId))
        postDao.addPost(PostStoreData("Other", "https://other.com", userId))

        val found = postDao.findPost(userId, PostType.UNREAD, "https://find-me.com/article")
        assertEquals(1, found.size)
        assertEquals("Found", found[0].title)
    }

    @Test
    fun `findPost returns empty for non-existing URL`() {
        postDao.addPost(PostStoreData("Exists", "https://exists.com", userId))

        val found = postDao.findPost(userId, PostType.UNREAD, "https://nonexistent.com")
        assertTrue(found.isEmpty())
    }

    @Test
    fun `getPostCount returns correct count`() {
        assertEquals(0, postDao.getPostCount(userId, PostType.UNREAD))

        postDao.addPost(PostStoreData("P1", "https://one.com", userId))
        postDao.addPost(PostStoreData("P2", "https://two.com", userId))

        assertEquals(2, postDao.getPostCount(userId, PostType.UNREAD))
    }

    @Test
    fun `getRandomPost returns post for user`() {
        postDao.addPost(PostStoreData("Random Post", "https://random.com", userId))

        val random = postDao.getRandomPost(userId)
        assertNotNull(random)
        assertEquals("Random Post", random!!.title)
    }

    @Test
    fun `getRandomPost returns null when no posts`() {
        val random = postDao.getRandomPost(userId)
        assertNull(random)
    }

    @Test
    fun `addToArchivePost moves post to archive table`() {
        val postId = postDao.addPost(PostStoreData("Archive Me", "https://archive.com", userId))

        postDao.addToArchivePost(postId, userId)
        postDao.deletePost(postId, userId, PostType.UNREAD)

        assertNull(postDao.getPost(postId, userId, PostType.UNREAD))
        val archiveCount = postDao.getPostCount(userId, PostType.ARCHIVE)
        assertEquals(1, archiveCount)
    }

    @Test
    fun `addToUnreadPost moves post back from archive`() {
        val postId = postDao.addPost(PostStoreData("Unread Me", "https://unread.com", userId))
        postDao.addToArchivePost(postId, userId)
        postDao.deletePost(postId, userId, PostType.UNREAD)

        val archivePostId = jdbcTemplate.queryForObject(
            "SELECT id FROM archive_post WHERE user_id = ?", Long::class.java, userId
        )!!

        postDao.addToUnreadPost(archivePostId, userId)
        postDao.deletePost(archivePostId, userId, PostType.ARCHIVE)

        assertEquals(0, postDao.getPostCount(userId, PostType.ARCHIVE))
        assertEquals(1, postDao.getPostCount(userId, PostType.UNREAD))
    }

    @Test
    fun `addPost stores og image url`() {
        val postId = postDao.addPost(
            PostStoreData("T", "https://example.com", userId, ogImageUrl = "https://example.com/og.png")
        )

        val post = postDao.getPost(postId, userId, PostType.UNREAD)

        assertEquals("https://example.com/og.png", post!!.ogImageUrl)
    }

    @Test
    fun `moving a post preserves created date and og image`() {
        val postId = postDao.addPost(
            PostStoreData("T", "https://example.com", userId, ogImageUrl = "https://example.com/og.png")
        )
        jdbcTemplate.update("UPDATE post SET created_date = NOW() - INTERVAL '5 days' WHERE id = ?", postId)
        val original = postDao.getPost(postId, userId, PostType.UNREAD)!!

        val archivedId = postDao.addToArchivePost(postId, userId)!!
        postDao.deletePost(postId, userId, PostType.UNREAD)
        val archived = postDao.getPost(archivedId, userId, PostType.ARCHIVE)!!
        assertEquals(original.createdDate, archived.createdDate)
        assertEquals("https://example.com/og.png", archived.ogImageUrl)

        val unreadId = postDao.addToUnreadPost(archivedId, userId)!!
        postDao.deletePost(archivedId, userId, PostType.ARCHIVE)
        val restored = postDao.getPost(unreadId, userId, PostType.UNREAD)!!
        assertEquals(original.createdDate, restored.createdDate)
        assertEquals("https://example.com/og.png", restored.ogImageUrl)
    }

    @Test
    fun `getOldestPost returns the oldest unread post`() {
        val newer = postDao.addPost(PostStoreData("Newer", "https://a.com", userId))
        val older = postDao.addPost(PostStoreData("Older", "https://b.com", userId))
        jdbcTemplate.update("UPDATE post SET created_date = NOW() - INTERVAL '10 days' WHERE id = ?", older)
        jdbcTemplate.update("UPDATE post SET created_date = NOW() - INTERVAL '1 day' WHERE id = ?", newer)

        val oldest = postDao.getOldestPost(userId)

        assertEquals(older, oldest!!.id)
    }

    @Test
    fun `getOldestPost returns null when no posts`() {
        assertNull(postDao.getOldestPost(userId))
    }

    @Test
    fun `getRandomPosts caps the result at the requested count`() {
        repeat(5) { i -> postDao.addPost(PostStoreData("Post $i", "https://r$i.com", userId)) }

        assertEquals(3, postDao.getRandomPosts(userId, 3).size)
    }

    @Test
    fun `getRandomPosts returns the whole shelf when it is smaller than the count`() {
        repeat(2) { i -> postDao.addPost(PostStoreData("Post $i", "https://s$i.com", userId)) }

        assertEquals(2, postDao.getRandomPosts(userId, 8).size)
    }

    @Test
    fun `getRandomPosts returns empty list when no posts`() {
        assertTrue(postDao.getRandomPosts(userId, 8).isEmpty())
    }

    @Test
    fun `getRandomPosts only returns posts owned by the user`() {
        val otherUserId = jdbcTemplate.queryForObject(
            """INSERT INTO users(telegram_id, username, first_name, last_name, settings)
               VALUES (998, 'other', 'Other', 'User', '{"languageCode":"en","tgFeedEntriesNumber":3}'::jsonb)
               RETURNING id""",
            Long::class.java
        )!!
        postDao.addPost(PostStoreData("Mine", "https://mine.com", userId))
        postDao.addPost(PostStoreData("Theirs", "https://theirs.com", otherUserId))

        val posts = postDao.getRandomPosts(userId, 8)

        assertEquals(1, posts.size)
        assertEquals("Mine", posts[0].title)
    }

    @Test
    fun `getRandomPosts does not return archived posts`() {
        val postId = postDao.addPost(PostStoreData("Read already", "https://done.com", userId))
        postDao.addToArchivePost(postId, userId)
        postDao.deletePost(postId, userId, PostType.UNREAD)

        assertTrue(postDao.getRandomPosts(userId, 8).isEmpty())
    }

    @Test
    fun `getRandomPosts actually shuffles rather than paging`() {
        repeat(20) { i -> postDao.addPost(PostStoreData("Post $i", "https://sh$i.com", userId)) }

        // Three draws of 8 out of 20 landing on the very same set would be a
        // 1-in-10^10 coincidence; an unshuffled LIMIT hits it every time.
        val seen = (1..3).flatMap { postDao.getRandomPosts(userId, 8) }.map { it.id }.toSet()

        assertTrue(seen.size > 8, "expected more than 8 distinct posts across three draws, got ${seen.size}")
    }

    private fun insert(table: String, id: Long, url: String, daysAgo: Int) {
        jdbcTemplate.update(
            "INSERT INTO $table(id, title, url, user_id, created_date) VALUES (?, ?, ?, ?, now() - make_interval(days => ?))",
            id, url, url, userId, daysAgo,
        )
    }

    private fun label(name: String): Long = jdbcTemplate.queryForObject(
        "INSERT INTO label(user_id, name) VALUES (?, ?) RETURNING id", Long::class.java, userId, name,
    )!!

    @Test
    fun `getPosts oldest first pages through in ascending order`() {
        (1..5).forEach { insert("post", 800_000L + it, "https://e.com/$it", daysAgo = it) }

        val first = postDao.getPosts(userId, PostType.UNREAD, 2, 0, FeedSort.OLDEST).map { it.url }
        val second = postDao.getPosts(userId, PostType.UNREAD, 2, 2, FeedSort.OLDEST).map { it.url }
        val newest = postDao.getPosts(userId, PostType.UNREAD, 2, 0, FeedSort.NEWEST).map { it.url }

        assertEquals(listOf("https://e.com/5", "https://e.com/4"), first)
        assertEquals(listOf("https://e.com/3", "https://e.com/2"), second)
        assertEquals(listOf("https://e.com/1", "https://e.com/2"), newest)
    }

    @Test
    fun `getPosts sorts both shelves together on ALL`() {
        insert("post", 800_001, "https://e.com/unread-new", daysAgo = 1)
        insert("archive_post", 800_002, "https://e.com/archived-old", daysAgo = 9)
        insert("post", 800_003, "https://e.com/unread-old", daysAgo = 5)

        val oldest = postDao.getPosts(userId, PostType.ALL, 10, 0, FeedSort.OLDEST).map { it.url }

        assertEquals(listOf("https://e.com/archived-old", "https://e.com/unread-old", "https://e.com/unread-new"), oldest)
    }

    @Test
    fun `label filter checks each shelf against its own links when ids coincide`() {
        // Same id in both tables, the label only on the archived one.
        insert("post", 800_100, "https://e.com/unread-same-id", daysAgo = 1)
        insert("archive_post", 800_100, "https://e.com/archived-same-id", daysAgo = 2)
        insert("post", 800_101, "https://e.com/unread-labelled", daysAgo = 3)
        val kotlin = label("kotlin")
        jdbcTemplate.update("INSERT INTO archive_post_label(post_id, label_id) VALUES (?, ?)", 800_100L, kotlin)
        jdbcTemplate.update("INSERT INTO post_label(post_id, label_id) VALUES (?, ?)", 800_101L, kotlin)

        val all = postDao.getPosts(userId, PostType.ALL, 10, 0, labelId = kotlin).map { it.url }
        val unread = postDao.getPosts(userId, PostType.UNREAD, 10, 0, labelId = kotlin).map { it.url }

        assertEquals(listOf("https://e.com/archived-same-id", "https://e.com/unread-labelled"), all)
        assertEquals(listOf("https://e.com/unread-labelled"), unread)
    }

    @Test
    fun `label filter keeps the order and the offset`() {
        val kotlin = label("kotlin")
        (1..4).forEach {
            insert("post", 800_200L + it, "https://e.com/l$it", daysAgo = it)
            if (it != 2) jdbcTemplate.update("INSERT INTO post_label(post_id, label_id) VALUES (?, ?)", 800_200L + it, kotlin)
        }

        val page = postDao.getPosts(userId, PostType.UNREAD, 2, 1, FeedSort.OLDEST, kotlin).map { it.url }

        assertEquals(listOf("https://e.com/l3", "https://e.com/l1"), page)
    }
}
