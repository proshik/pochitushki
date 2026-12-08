package ru.proshik.pochitushki.controller

import org.junit.jupiter.api.AfterEach
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.test.web.servlet.MockMvc
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get
import org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath
import org.springframework.test.web.servlet.result.MockMvcResultMatchers.status
import ru.proshik.pochitushki.BaseIntegrationTest

/**
 * `GET /api/v1/profile/settings` — read access for the Chrome extension (it localizes
 * itself by `languageCode`). Header auth (`X-Auth-Token`) and cookie auth both work;
 * no token is still 401.
 */
@AutoConfigureMockMvc
class ProfileApiSettingsTest : BaseIntegrationTest() {

    @Autowired private lateinit var mockMvc: MockMvc
    @Autowired private lateinit var jdbcTemplate: JdbcTemplate

    private var userId = 0L

    @BeforeEach
    fun setUp() {
        userId = jdbcTemplate.queryForObject(
            """INSERT INTO users(telegram_id, username, first_name, settings)
               VALUES (7303, 'profile-settings', 'Profile', '{"languageCode":"ru","showOgCovers":true,"feedSort":"newest"}'::jsonb) RETURNING id""",
            Long::class.java,
        )!!
    }

    @AfterEach
    fun tearDown() {
        jdbcTemplate.execute("DELETE FROM users")
    }

    @Test
    fun `header token reads settings`() {
        mockMvc.perform(
            get("/api/v1/profile/settings").header("X-Auth-Token", jwtService.createToken(userId)),
        )
            .andExpect(status().isOk)
            .andExpect(jsonPath("$.languageCode").value("ru"))
            .andExpect(jsonPath("$.showOgCovers").value(true))
            .andExpect(jsonPath("$.feedSort").value("newest"))
    }

    @Test
    fun `cookie token reads settings`() {
        mockMvc.perform(
            get("/api/v1/profile/settings").cookie(jakarta.servlet.http.Cookie("auth_token", jwtService.createToken(userId))),
        )
            .andExpect(status().isOk)
            .andExpect(jsonPath("$.languageCode").value("ru"))
    }

    @Test
    fun `no token is 401`() {
        mockMvc.perform(get("/api/v1/profile/settings")).andExpect(status().isUnauthorized)
    }
}