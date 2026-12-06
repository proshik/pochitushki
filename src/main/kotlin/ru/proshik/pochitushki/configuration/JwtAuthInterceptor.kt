package ru.proshik.pochitushki.configuration

import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import org.slf4j.LoggerFactory
import org.springframework.dao.DataAccessException
import org.springframework.http.HttpStatus
import org.springframework.stereotype.Component
import org.springframework.web.servlet.HandlerInterceptor
import ru.proshik.pochitushki.model.FeedSort
import ru.proshik.pochitushki.service.JwtService
import ru.proshik.pochitushki.service.UserService
import java.time.LocalDateTime
import java.time.ZoneId
import java.util.Locale

@Component
class JwtAuthInterceptor(
    private val jwtService: JwtService,
    private val userService: UserService,
) : HandlerInterceptor {

    private val logger = LoggerFactory.getLogger(javaClass)

    override fun preHandle(
        request: HttpServletRequest,
        response: HttpServletResponse,
        handler: Any,
    ): Boolean {
        // Cookie first (the web client), then the `X-Auth-Token` header. The header exists for
        // non-browser API clients that cannot rely on ambient cookies: the Chrome extension
        // fetches cross-origin from a service worker, where a hand-set `Cookie` header is not
        // guaranteed to survive. A custom header is always delivered. Web pages cannot set
        // arbitrary request headers cross-origin without CORS approval, so this adds no
        // cross-site surface beyond what the cookie already allows.
        val token = request.cookies?.firstOrNull { it.name == "auth_token" }?.value
            ?: request.getHeader("X-Auth-Token")?.takeIf { it.isNotBlank() }
        val tokenInfo = token?.let { jwtService.parseToken(it) }

        if (tokenInfo == null) {
            return reject(request, response)
        }

        val userId = tokenInfo.userId

        // One user lookup per request already happens here for the locale; the
        // cover preference rides along rather than costing every controller
        // that renders a card its own query.
        val user = try {
            userService.getUserByUserId(userId)
        } catch (e: DataAccessException) {
            logger.warn("Failed to load user {}, falling back to defaults", userId, e)
            null
        }

        // Logout stamps tokens_valid_after, so a token minted before it is dead even though its
        // signature and exp still check out. This is the revocation a stateless JWT otherwise
        // cannot have, and it costs nothing: the row is already loaded for the locale.
        if (user != null && isRevoked(tokenInfo, user.tokensValidAfter)) {
            logger.info("Refused a token issued before logout: userId={}", userId)
            return reject(request, response)
        }

        request.setAttribute("userId", userId)
        val settings = user?.settings
        request.setAttribute("_userLocale", Locale(settings?.languageCode ?: "ru"))
        request.setAttribute(SHOW_OG_COVERS, settings?.showOgCovers ?: true)
        request.setAttribute(FEED_SORT, FeedSort.from(settings?.feedSort))
        request.setAttribute(MINI_APP, tokenInfo.miniApp)

        return true
    }

    private fun isRevoked(tokenInfo: JwtService.TokenInfo, validAfter: LocalDateTime?): Boolean {
        if (validAfter == null) return false
        val issuedAt = tokenInfo.issuedAt ?: return true // no iat — cannot prove it postdates the logout
        return issuedAt.isBefore(validAfter.atZone(ZoneId.systemDefault()).toInstant())
    }

    private fun reject(request: HttpServletRequest, response: HttpServletResponse): Boolean {
        if (request.requestURI.startsWith("/api/")) {
            response.status = HttpStatus.UNAUTHORIZED.value()
        } else {
            response.sendRedirect("/login")
        }
        return false
    }

    companion object {
        /** Request attribute carrying UserSettingsData.showOgCovers to the controllers. */
        const val SHOW_OG_COVERS = "showOgCovers"

        /** Request attribute carrying UserSettingsData.feedSort (as [FeedSort]) to the controllers. */
        const val FEED_SORT = "feedSort"

        /** Request attribute: the session was opened inside Telegram (JWT claim `tma`). */
        const val MINI_APP = "miniApp"
    }
}
