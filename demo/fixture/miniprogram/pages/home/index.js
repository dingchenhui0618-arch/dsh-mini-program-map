Page({
  onLoad: function () {
    wx.navigateTo({ url: '/pages/list/index' })
    wx.navigateTo({ url: '/pages/detail/index?from=home' })
    wx.switchTab({ url: '/pages/mine/index' })
    wx.navigateTo({ url: '/pages/search/index' })
  },
})
