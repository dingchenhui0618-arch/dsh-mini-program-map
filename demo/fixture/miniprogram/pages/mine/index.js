Page({
  onLoad: function () {
    wx.navigateTo({ url: '/packageA/pages/coupon/index' })
    wx.navigateTo({ url: '/pages/settings/index' })
    wx.switchTab({ url: '/pages/home/index' })
  },
})
