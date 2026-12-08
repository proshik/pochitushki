package ru.proshik.pochitushki.configuration

import jakarta.servlet.http.HttpServletRequest
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import org.springframework.mock.web.MockFilterChain
import org.springframework.mock.web.MockHttpServletRequest
import org.springframework.mock.web.MockHttpServletResponse

class CsrfOriginFilterTest {

    private val filter = CsrfOriginFilter()

    private fun post(uri: String, origin: String?, secFetchSite: String?): Pair<MockHttpServletResponse, MockFilterChain> {
        val request = MockHttpServletRequest()
        request.method = "POST"
        request.requestURI = uri
        request.scheme = "http"
        request.serverName = "localhost"
        request.serverPort = 8080
        origin?.let { request.addHeader("Origin", it) }
        secFetchSite?.let { request.addHeader("Sec-Fetch-Site", it) }
        val response = MockHttpServletResponse()
        val chain = MockFilterChain()
        filter.doFilter(request, response, chain)
        return Pair(response, chain)
    }

    @Test
    fun `get requests pass regardless of origin`() {
        val request = MockHttpServletRequest()
        request.method = "GET"
        request.requestURI = "/api/v1/posts"
        request.addHeader("Origin", "https://evil.example")
        val response = MockHttpServletResponse()
        val chain = MockFilterChain()
        filter.doFilter(request, response, chain)
        assertEquals(200, response.status)
        assertTrue(chain.request != null)
    }

    @Test
    fun `post from a first-party extension origin is trusted`() {
        val (response, chain) = post("/api/v1/posts", "chrome-extension://abc123", null)
        assertEquals(200, response.status)
        assertTrue(chain.request != null)
    }

    @Test
    fun `post from firefox and safari extension origins are trusted`() {
        for (origin in listOf("moz-extension://uuid", "safari-web-extension://uuid", "edge-extension://uuid")) {
            val (response, chain) = post("/api/v1/posts", origin, null)
            assertEquals(200, response.status, origin)
            assertTrue(chain.request != null, origin)
        }
    }

    @Test
    fun `post from a cross-site origin is rejected`() {
        val (response, chain) = post("/api/v1/posts", "https://evil.example", null)
        assertEquals(403, response.status)
        assertTrue(chain.request == null)
    }

    @Test
    fun `post from the expected origin passes`() {
        val (response, chain) = post("/api/v1/posts", "http://localhost:8080", null)
        assertEquals(200, response.status)
        assertTrue(chain.request != null)
    }

    @Test
    fun `post with no origin and no fetch metadata is left alone`() {
        val (response, chain) = post("/api/v1/posts", null, null)
        assertEquals(200, response.status)
        assertTrue(chain.request != null)
    }

    @Test
    fun `post with no origin and same-origin fetch metadata passes`() {
        val (response, chain) = post("/api/v1/posts", null, "same-origin")
        assertEquals(200, response.status)
        assertTrue(chain.request != null)
    }

    @Test
    fun `post with no origin and cross-site fetch metadata is rejected`() {
        val (response, chain) = post("/api/v1/posts", null, "cross-site")
        assertEquals(403, response.status)
        assertTrue(chain.request == null)
    }
}