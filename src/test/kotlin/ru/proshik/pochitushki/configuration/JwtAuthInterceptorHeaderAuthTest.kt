package ru.proshik.pochitushki.configuration

import jakarta.servlet.http.Cookie
import org.junit.jupiter.api.AfterEach
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.test.web.servlet.MockMvc
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get
import ru.proshik.pochitushki.BaseIntegrationTest

/**
 * `X-Auth-Token` as the fallback channel for non-browser API clients (the Chrome
 * extension fetches cross-origin from a service worker, where a hand-set `Cookie`
 * header is not guaranteed to survive). The cookie stays the primary channel for
 * the web client.
 */
@AutoConfigureMockMvc
class JwtAuthInterceptorHeaderAuthTest : BaseIntegrationTest() {

    @Autowired private lateinit var mockMvc: MockMvc
    @Autowired private lateinit var jwtService: ru.proshik.pochitushki.service.JwtService
    @Autowired private lateinit var jdbcTemplate: JdbcTemplate

    private var userId = 0L

    @BeforeEach
    fun setUp() {
        userId = jdbcTemplate.queryForObject(
            """INSERT INTO users(telegram_id, username, first_name, settings)
               VALUES (7302, 'header-auth', 'Header', '{"languageCode":"en"}'::jsonb) RETURNING id""",
            Long::class.java,
        )!!
    }

    @AfterEach
    fun tearDown() {
        jdbcTemplate.execute("DELETE FROM users")
    }

    private fun status(path: String): Int =
        mockMvc.perform(get(path)).andReturn().response.status

    @Test
    fun `header token authenticates without a cookie`() {
        val status = mockMvc.perform(
            get("/api/v1/posts/fragment?type=unread&offset=0")
                .header("X-Auth-Token", jwtService.createToken(userId)),
        ).andReturn().response.status
        assertEquals(200, status)
    }

    @Test
    fun `cookie still authenticates as before`() {
        val status = mockMvc.perform(
            get("/api/v1/posts/fragment?type=unread&offset=0")
                .cookie(Cookie("auth_token", jwtService.createToken(userId))),
        ).andReturn().response.status
        assertEquals(200, status)
    }

    @Test
    fun `no token at all is still 401`() {
        assertEquals(401, status("/api/v1/posts/fragment?type=unread&offset=0"))
    }

    @Test
    fun `garbage header token is still 401`() {
        val status = mockMvc.perform(
            get("/api/v1/posts/fragment?type=unread&offset=0")
                .header("X-Auth-Token", "garbage"),
        ).andReturn().response.status
        assertEquals(401, status)
    }
}